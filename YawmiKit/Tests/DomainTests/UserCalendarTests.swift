import Domain
import Foundation
import Testing

/// W4: the day and the week of a user follow the user's own zone and week start. The rows are the
/// ones of `api/tests/test_calendar.py` (the Python reference): 23:59:59 and 00:00:00 local, across
/// the daylight saving changes of Los Angeles and London, for a Sunday and a Monday week start.
struct UserCalendarTests {
    private static func date(_ unixSeconds: Int) -> Date {
        Date(timeIntervalSince1970: Double(unixSeconds))
    }

    private static func bounds(_ month1: Int, _ day1: Int, _ month2: Int, _ day2: Int) -> PeriodBounds {
        PeriodBounds(
            start: DayKey(year: 2026, month: month1, day: day1),
            end: DayKey(year: 2026, month: month2, day: day2)
        )
    }

    /// (zone, unix seconds, local day, Sunday week, Monday week)
    static let rows: [(String, Int, (Int, Int, Int), (Int, Int, Int, Int), (Int, Int, Int, Int))] = [
        ("America/Los_Angeles", 1772956799, (2026, 3, 7), (3, 1, 3, 7), (3, 2, 3, 8)),  // 2026-03-08T07:59:59Z
        ("America/Los_Angeles", 1772956800, (2026, 3, 8), (3, 8, 3, 14), (3, 2, 3, 8)),  // 2026-03-08T08:00:00Z
        ("America/Los_Angeles", 1773039599, (2026, 3, 8), (3, 8, 3, 14), (3, 2, 3, 8)),  // 2026-03-09T06:59:59Z
        ("America/Los_Angeles", 1773039600, (2026, 3, 9), (3, 8, 3, 14), (3, 9, 3, 15)),  // 2026-03-09T07:00:00Z
        ("America/Los_Angeles", 1793516399, (2026, 10, 31), (10, 25, 10, 31), (10, 26, 11, 1)),  // 2026-11-01T06:59:59Z
        ("America/Los_Angeles", 1793516400, (2026, 11, 1), (11, 1, 11, 7), (10, 26, 11, 1)),  // 2026-11-01T07:00:00Z
        ("America/Los_Angeles", 1793606399, (2026, 11, 1), (11, 1, 11, 7), (10, 26, 11, 1)),  // 2026-11-02T07:59:59Z
        ("America/Los_Angeles", 1793606400, (2026, 11, 2), (11, 1, 11, 7), (11, 2, 11, 8)),  // 2026-11-02T08:00:00Z
        ("Europe/London", 1774742399, (2026, 3, 28), (3, 22, 3, 28), (3, 23, 3, 29)),  // 2026-03-28T23:59:59Z
        ("Europe/London", 1774742400, (2026, 3, 29), (3, 29, 4, 4), (3, 23, 3, 29)),  // 2026-03-29T00:00:00Z
        ("Europe/London", 1774825199, (2026, 3, 29), (3, 29, 4, 4), (3, 23, 3, 29)),  // 2026-03-29T22:59:59Z
        ("Europe/London", 1774825200, (2026, 3, 30), (3, 29, 4, 4), (3, 30, 4, 5)),  // 2026-03-29T23:00:00Z
    ]

    @Test
    func dayAndWeekFollowTheZoneAcrossClockChanges() throws {
        for (zone, unix, day, sunday, monday) in Self.rows {
            let instant = Self.date(unix)
            let sun = try #require(UserCalendar(timeZoneIdentifier: zone, weekStart: .sun), "\(zone)")
            let mon = try #require(UserCalendar(timeZoneIdentifier: zone, weekStart: .mon), "\(zone)")
            #expect(sun.day(for: instant) == DayKey(year: day.0, month: day.1, day: day.2), "\(zone) \(unix)")
            #expect(sun.week(containing: instant) == Self.bounds(sunday.0, sunday.1, sunday.2, sunday.3), "\(zone) \(unix) sun")
            #expect(mon.week(containing: instant) == Self.bounds(monday.0, monday.1, monday.2, monday.3), "\(zone) \(unix) mon")
        }
    }

    @Test
    func twoZonesSeeADifferentTodayAtTheSameInstant() throws {
        // 2026-11-10T22:00:00Z: already Wednesday the 11th in Riyadh, still Tuesday in Los Angeles
        let instant = Self.date(1_794_348_000)
        let riyadh = UserCalendar.default
        let la = try #require(UserCalendar(timeZoneIdentifier: "America/Los_Angeles"))
        #expect(riyadh.day(for: instant) == DayKey(year: 2026, month: 11, day: 11))
        #expect(la.day(for: instant) == DayKey(year: 2026, month: 11, day: 10))
    }

    @Test
    func theDefaultsAreRiyadhAndSunday() {
        #expect(UserCalendar.default.weekStart == .sun)
        #expect(UserCalendar.defaultTimeZoneIdentifier == "Asia/Riyadh")
        #expect(UserCalendar.default.timeZone.secondsFromGMT(for: Date(timeIntervalSince1970: 0)) == 3 * 3600)
    }

    @Test
    func anUnknownZoneIsRefused() {
        #expect(UserCalendar(timeZoneIdentifier: "Mars/Base") == nil)
    }
}
