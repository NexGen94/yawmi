import Foundation

/// The calendar of one user (W4): the zone that decides their day and the day their week starts on.
///
/// `Asia/Riyadh` and Sunday are only the defaults of a user who has not chosen; every function that
/// turns an instant into a day or a week takes the user's values from here, never a constant.
/// The zone follows the platform's time zone database, so a daylight saving change moves the day
/// boundary exactly as the server's reference (`yawmi.domain.calendar.UserCalendar`) does.
public struct UserCalendar: Sendable, Equatable {
    /// The zone of a user who has not set one (the server's default too).
    public static let defaultTimeZoneIdentifier = "Asia/Riyadh"
    /// The week start of a user who has not set one.
    public static let defaultWeekStart: WeekStart = .sun

    public let timeZone: TimeZone
    public let weekStart: WeekStart

    public init(timeZone: TimeZone, weekStart: WeekStart) {
        self.timeZone = timeZone
        self.weekStart = weekStart
    }

    /// The calendar for an IANA zone name, or `nil` when the platform does not know the zone.
    public init?(timeZoneIdentifier: String, weekStart: WeekStart = UserCalendar.defaultWeekStart) {
        guard let zone = TimeZone(identifier: timeZoneIdentifier) else { return nil }
        self.init(timeZone: zone, weekStart: weekStart)
    }

    /// Asia/Riyadh and Sunday.
    public static var `default`: UserCalendar {
        UserCalendar(timeZone: DayBoundary.riyadh, weekStart: defaultWeekStart)
    }

    /// The user's local day of `instant`.
    public func day(for instant: Date) -> DayKey {
        DayBoundary.dayKey(for: instant, timeZone: timeZone)
    }

    /// The first and last day of the user's week that holds `instant`.
    public func week(containing instant: Date) -> PeriodBounds {
        HabitRules.periodBounds(containing: day(for: instant), period: .week, weekStart: weekStart)
    }
}
