/// The kept streak of a daily habit (V2-P9): the weekly rest day with an effective date, two grace
/// days a month and the milestones. A line-by-line port of `api/yawmi/domain/kept.py`, the
/// authority; the shared vectors (`kept_streak.json`) prove the two agree.
///
/// One forward walk over the scheduled days from `startDay` to `min(today, endDay)`:
/// - a counted day (a build habit's target reached; an abstain habit's day without a slip, settled
///   the day after) adds to the streak; its first 7, 30 and 100 are milestones, and so is the first
///   counted day after 7 or more lapses in a row (`return`, build habits only);
/// - a neutral day neither adds nor breaks: skip or vacation without progress, the rest day in
///   force that day (build habits only), and today unless a slip is logged;
/// - a lapse: the first two of a calendar month are grace days, the third starts a new streak.
/// The rest day is a list of changes, each in force from its day, so a past day never changes;
/// before the first change (or with none) it is Friday. `weekday` uses the mask numbering
/// (0 = Sunday ... 6 = Saturday) and `nil` means no rest day.
public enum KeptRules {
    public static let gracePerMonth = 2
    public static let defaultRestWeekday = 5
    public static let returnGap = 7
    static let daySteps: [(Int, MilestoneKind)] = [(7, .week), (30, .month), (100, .hundred)]

    public enum MilestoneKind: String, Codable, Sendable {
        case week, month, hundred, goal
        case comeback = "return"
    }

    public struct RestChange: Hashable, Codable, Sendable {
        public let weekday: Int?
        public let from: DayKey

        public init(weekday: Int?, from: DayKey) {
            self.weekday = weekday
            self.from = from
        }
    }

    public struct Milestone: Hashable, Sendable {
        public let kind: MilestoneKind
        public let day: DayKey
        /// The threshold (7, 30, 100); for `return` the lapses before it.
        public let n: Int
    }

    public struct Result: Hashable, Sendable {
        public let streak: Int
        public let best: Int
        /// The grace days used in today's month, oldest first.
        public let graceUsed: [DayKey]
        public let graceLeft: Int
        public let milestones: [Milestone]
    }

    public enum RestError: Error, Hashable, Sendable {
        case weekdayOutsideTheWeek(Int)
        case twoChangesOnOneDay(DayKey)
        case notDaily
    }

    /// The changes sorted by effective date, after refusing a weekday outside the week or a
    /// repeated date.
    public static func checkRest(_ changes: [RestChange]) throws(RestError) -> [RestChange] {
        let ordered = changes.sorted { $0.from < $1.from }
        for change in ordered {
            if let weekday = change.weekday, !(0...6).contains(weekday) { throw .weekdayOutsideTheWeek(weekday) }
        }
        for (before, after) in zip(ordered, ordered.dropFirst()) where before.from == after.from {
            throw .twoChangesOnOneDay(after.from)
        }
        return ordered
    }

    /// The rest weekday in force on `day`: the last change in force on or before it, else Friday.
    public static func restWeekday(on day: DayKey, _ changes: [RestChange]) throws(RestError) -> Int? {
        var weekday: Int? = defaultRestWeekday
        for change in try checkRest(changes) {
            if change.from > day { break }
            weekday = change.weekday
        }
        return weekday
    }

    enum Verdict { case count, neutral, lapse }

    /// The rest day is for a build habit on an every-day schedule only: a weekdays schedule names its days.
    public static func restApplies(_ spec: HabitSpec) -> Bool {
        spec.polarity != .abstain && spec.scheduleKind == .everyDay
    }

    static func judge(
        _ spec: HabitSpec, _ total: HabitRules.DayTotal?, _ day: Int, _ today: Int, _ rest: Int?
    ) -> Verdict {
        if spec.polarity == .abstain {
            // every scheduled day is in the aggregate: kept with value 1, a slip, or neutral
            if HabitRules.isSkipped(total) { return .neutral }
            if (total?.done ?? 0) > 0 { return day < today ? .count : .neutral }
            return .lapse
        }
        if let total, HabitRules.atLeast(total.done, spec.targetPerPeriod) { return .count }
        if HabitRules.isSkipped(total) || day == today { return .neutral }
        if restApplies(spec) && rest == weekday(day) { return .neutral }
        return .lapse
    }

    struct Walk {
        let abstain: Bool
        var streak = 0
        var best = 0
        var gap = 0
        var lapses: [Int: Int] = [:]
        var grace: [Int: [DayKey]] = [:]
        var milestones: [Milestone] = []
        var got = Set<MilestoneKind>()

        static func month(_ day: Int) -> Int {
            let key = DayKey(epochDay: day)
            return key.year * 12 + key.month
        }

        mutating func count(_ day: Int) {
            // «عودة بعد انقطاع»: مع كل عودة بعد انقطاع، بعد يوم محسوب سبقها، لا عند أول بداية
            if !abstain && best > 0 && gap >= returnGap {
                milestones.append(Milestone(kind: .comeback, day: DayKey(epochDay: day), n: gap))
            }
            gap = 0
            streak += 1
            best = max(best, streak)
            for (n, kind) in daySteps where streak == n && !got.contains(kind) {
                got.insert(kind)
                milestones.append(Milestone(kind: kind, day: DayKey(epochDay: day), n: n))
            }
        }

        mutating func lapse(_ day: Int) {
            gap += 1
            if streak == 0 { return }  // no streak to rescue: the day is only missed, no grace day is spent
            let key = Self.month(day)
            let seen = (lapses[key] ?? 0) + 1
            lapses[key] = seen
            if seen <= gracePerMonth {
                grace[key, default: []].append(DayKey(epochDay: day))
            } else {
                streak = 0
            }
        }

        func result(_ today: Int) -> Result {
            let key = Self.month(today)
            return Result(
                streak: streak, best: best, graceUsed: grace[key] ?? [],
                graceLeft: max(0, gracePerMonth - (lapses[key] ?? 0)), milestones: milestones
            )
        }
    }

    /// The kept streak of a daily habit on `today`, with the rest day and the two grace days.
    public static func keptStreak(
        _ spec: HabitSpec, logs: [HabitLog], today: DayKey, rest: [RestChange]
    ) throws -> Result {
        let schedule = try Schedule(spec)
        if spec.period != .day { throw RestError.notDaily }
        let changes = try checkRest(rest)
        let now = today.epochDay
        let days = HabitRules.aggregate(spec, schedule, logs, now)
        let last = min(now, schedule.last)
        var walk = Walk(abstain: spec.polarity == .abstain)
        if schedule.start <= last {
            for day in schedule.start...last where schedule.contains(day) {
                let rest = try restWeekday(on: DayKey(epochDay: day), changes)
                switch judge(spec, days[day], day, now, rest) {
                case .count: walk.count(day)
                case .lapse: walk.lapse(day)
                case .neutral: break
                }
            }
        }
        return walk.result(now)
    }
}
