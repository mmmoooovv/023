//! Budget accounting: R = 4k rollouts and P = 3k improvement stages.

use crate::json::Json;

pub fn expected_rollouts(k: usize) -> usize {
    4 * k
}
pub fn expected_sessions(k: usize) -> usize {
    3 * k
}

#[derive(Debug, Clone)]
pub struct Entry {
    pub kind: &'static str,
    pub label: String,
    pub usd: f64,
    pub cached: bool,
    pub attempts: usize,
}

#[derive(Debug, Clone, Default)]
pub struct Ledger {
    pub mode: String,
    pub task_id: String,
    pub k: usize,
    pub entries: Vec<Entry>,
}

impl Ledger {
    pub fn new(mode: &str, task_id: &str, k: usize) -> Self {
        Ledger { mode: mode.into(), task_id: task_id.into(), k, entries: Vec::new() }
    }
    pub fn rollout(&mut self, label: &str, usd: f64, cached: bool) {
        self.entries.push(Entry { kind: "rollout", label: label.into(), usd, cached, attempts: 1 });
    }
    pub fn session(&mut self, label: &str, usd: f64, cached: bool, attempts: usize) {
        self.entries.push(Entry { kind: "session", label: label.into(), usd, cached, attempts });
    }
    pub fn r(&self) -> usize {
        self.entries.iter().filter(|e| e.kind == "rollout").count()
    }
    pub fn p(&self) -> usize {
        self.entries.iter().filter(|e| e.kind == "session").count()
    }
    pub fn usd(&self) -> f64 {
        (self.entries.iter().map(|e| e.usd).sum::<f64>() * 1e6).round() / 1e6
    }
    pub fn labels(&self, kind: &str) -> Vec<String> {
        self.entries.iter().filter(|e| e.kind == kind).map(|e| e.label.clone()).collect()
    }
    pub fn assert_identity(&self) -> Result<(), String> {
        let want_r = expected_rollouts(self.k);
        let want_p = expected_sessions(self.k);
        let rl = self.labels("rollout");
        let sl = self.labels("session");
        let mut dupes: Vec<String> = Vec::new();
        for l in &rl {
            if rl.iter().filter(|x| *x == l).count() > 1 && !dupes.contains(l) {
                dupes.push(l.clone());
            }
        }
        for l in &sl {
            if sl.iter().filter(|x| *x == l).count() > 1 && !dupes.contains(l) {
                dupes.push(l.clone());
            }
        }
        if dupes.is_empty() && self.r() == want_r && self.p() == want_p {
            return Ok(());
        }
        let mut detail = vec![
            format!("{}-{} {}: R={} (want {want_r}), P={} (want {want_p})", self.mode, self.k, self.task_id, self.r(), self.p()),
            format!("  rollouts: {}", if rl.is_empty() { "(none)".into() } else { rl.join(", ") }),
            format!("  sessions: {}", if sl.is_empty() { "(none)".into() } else { sl.join(", ") }),
        ];
        if !dupes.is_empty() {
            detail.push(format!("  DUPLICATE labels: {dupes:?} -- a repeated label means two stages wrote the same run id"));
        }
        Err(detail.join("\n"))
    }
    pub fn to_json(&self) -> Json {
        let mut out = Json::obj();
        out.set("mode", Json::str(self.mode.clone()));
        out.set("task_id", Json::str(self.task_id.clone()));
        out.set("k", Json::int(self.k as i64));
        out.set("R", Json::int(self.r() as i64));
        out.set("expected_R", Json::int(expected_rollouts(self.k) as i64));
        out.set("P", Json::int(self.p() as i64));
        let attempts: usize = self.entries.iter().filter(|e| e.kind == "session").map(|e| e.attempts).sum();
        out.set("session_attempts", Json::int(attempts as i64));
        out.set("expected_P", Json::int(expected_sessions(self.k) as i64));
        out.set("usd", Json::float(self.usd()));
        let r_usd = (self.entries.iter().filter(|e| e.kind == "rollout").map(|e| e.usd).sum::<f64>() * 1e6).round() / 1e6;
        let s_usd = (self.entries.iter().filter(|e| e.kind == "session").map(|e| e.usd).sum::<f64>() * 1e6).round() / 1e6;
        out.set("rollout_usd", Json::float(r_usd));
        out.set("session_usd", Json::float(s_usd));
        out.set("rollouts", Json::Arr(self.labels("rollout").into_iter().map(Json::Str).collect()));
        out.set("sessions", Json::Arr(self.labels("session").into_iter().map(Json::Str).collect()));
        out
    }
}
