use chrono::{Duration, TimeZone, Utc, Datelike, Timelike};

enum Expr {
    EveryMinutes(i64),
    EveryHours(i64),
    Daily { hour: u32, minute: u32 },
    Weekly { weekday: u32, hour: u32, minute: u32 },
}

fn parse(expr: &str) -> Option<Expr> {
    let s = expr.trim();
    if let Some(rest) = s.strip_prefix("every ") {
        if let Some(n) = rest.strip_suffix('m') {
            return Some(Expr::EveryMinutes(n.parse().ok()?));
        }
        if let Some(n) = rest.strip_suffix('h') {
            return Some(Expr::EveryHours(n.parse().ok()?));
        }
    }
    if let Some(rest) = s.strip_prefix("daily ") {
        let (h, m) = rest.split_once(':')?;
        let h: u32 = h.parse().ok()?;
        let m: u32 = m.parse().ok()?;
        if h < 24 && m < 60 {
            return Some(Expr::Daily { hour: h, minute: m });
        }
    }
    if let Some(rest) = s.strip_prefix("weekly ") {
        let (day, time) = rest.split_once(' ')?;
        let weekday = weekday_num(day)?;
        let (h, m) = time.split_once(':')?;
        let h: u32 = h.parse().ok()?;
        let m: u32 = m.parse().ok()?;
        if h < 24 && m < 60 {
            return Some(Expr::Weekly { weekday, hour: h, minute: m });
        }
    }
    None
}

fn weekday_num(s: &str) -> Option<u32> {
    match s.to_lowercase().as_str() {
        "mon" | "monday"    => Some(0),
        "tue" | "tuesday"   => Some(1),
        "wed" | "wednesday" => Some(2),
        "thu" | "thursday"  => Some(3),
        "fri" | "friday"    => Some(4),
        "sat" | "saturday"  => Some(5),
        "sun" | "sunday"    => Some(6),
        _ => None,
    }
}

pub fn is_valid(expr: &str) -> bool {
    parse(expr).is_some()
}

pub fn next_run(expr: &str) -> Option<String> {
    let now = Utc::now();
    let next = match parse(expr)? {
        Expr::EveryMinutes(n) => now + Duration::minutes(n),
        Expr::EveryHours(n)   => now + Duration::hours(n),
        Expr::Daily { hour, minute } => {
            let today = now.date_naive().and_hms_opt(hour, minute, 0)?;
            let today = Utc.from_utc_datetime(&today);
            if today > now { today } else { today + Duration::days(1) }
        }
        Expr::Weekly { weekday, hour, minute } => {
            let base = now.date_naive().and_hms_opt(hour, minute, 0)?;
            let base = Utc.from_utc_datetime(&base);
            let cur = now.weekday().num_days_from_monday();
            let mut days = (weekday + 7 - cur) % 7;
            if days == 0 && base <= now { days = 7; }
            base + Duration::days(days as i64)
        }
    };
    Some(next.to_rfc3339())
}
