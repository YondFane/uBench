use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const WINDOW: Duration = Duration::from_secs(600);

#[derive(Clone, Copy, serde::Deserialize, serde::Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(super) enum Environment {
    Development,
    Test,
    Production,
}

#[derive(Default)]
pub(super) struct Grant(Option<(Instant, SystemTime)>);

fn epoch_ms(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

impl Grant {
    pub fn update(&mut self, writable: bool) -> u64 {
        self.0 = writable.then(|| (Instant::now() + WINDOW, SystemTime::now() + WINDOW));
        self.0.map_or(0, |(_, end)| epoch_ms(end))
    }

    pub fn check(
        &self,
        name: &str,
        action: &str,
        request: &Value,
        writable: bool,
    ) -> Result<(), String> {
        // Check both clocks after taking the session lock, including queued work and system sleep.
        // 在获得会话锁后检查两种时钟，覆盖排队和系统休眠的时间。
        let valid = self
            .0
            .is_some_and(|(deadline, end)| Instant::now() < deadline && SystemTime::now() < end);
        match action {
            "writable" if !request["enabled"].is_boolean() => {
                return Err("DB_INVALID_REQUEST".into())
            }
            "reveal" | "writable" if action == "reveal" || request["enabled"] == true => {
                if request["confirmation"].as_str() != Some(name.trim())
                    || (action == "writable"
                        && !request["purpose"].as_str().is_some_and(|s| {
                            !s.trim().is_empty()
                                && s.encode_utf16().count() <= 200
                                && !s.chars().any(char::is_control)
                        }))
                {
                    return Err("DB_PRODUCTION_CONFIRM".into());
                }
            }
            "insert" | "replace" | "delete" | "apply" | "commit" | "preflight" if !writable => {
                return Err("DB_READ_ONLY".into());
            }
            "query" | "table" | "preview" | "apply" | "commit" | "explain" | "preflight"
            | "insert" | "replace" | "delete"
                if writable && !valid =>
            {
                return Err("DB_PRODUCTION_EXPIRED".into());
            }
            _ => {}
        }
        Ok(())
    }
}

#[derive(Default)]
pub(super) struct Audit(Mutex<VecDeque<(String, Value)>>);
impl Audit {
    pub fn record(&self, id: &str, action: &str, success: bool) {
        // Keep only known operation names. Neither request nor response data belongs in the audit.
        // 仅记录已知操作名称。审计中不保留请求和响应内容。
        if !matches!(
            action,
            "unlock"
                | "lock"
                | "reveal"
                | "preflight"
                | "query"
                | "commit"
                | "rollback"
                | "apply"
                | "insert"
                | "replace"
                | "delete"
                | "explain"
                | "table"
                | "browse"
        ) || action == "preflight" && success
        {
            return;
        }
        let mut items = self.0.lock().unwrap_or_else(|error| error.into_inner());
        items.push_front((
            id.to_owned(),
            json!({"time": epoch_ms(SystemTime::now()), "action":action,"success":success}),
        ));
        items.truncate(256);
    }

    pub fn list(&self, id: &str) -> Value {
        let items = self.0.lock().unwrap_or_else(|error| error.into_inner());
        Value::Array(
            items
                .iter()
                .filter(|(owner, _)| owner == id)
                .map(|(_, entry)| entry.clone())
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grant_is_scoped_to_typed_confirmation_and_blocks_expired_writes_without_rolling_back() {
        let mut grant = Grant::default();
        let enable =
            json!({"enabled":true,"confirmation":"customers","purpose":"Correct an order"});
        for invalid in [
            Value::Null,
            json!(" "),
            json!("a\nb"),
            json!("a".repeat(201)),
            json!(123),
        ] {
            let mut denied = enable.clone();
            denied["purpose"] = invalid;
            for writable in [true, false] {
                assert_eq!(
                    grant
                        .check("customers", "writable", &denied, writable)
                        .unwrap_err(),
                    "DB_PRODUCTION_CONFIRM"
                );
            }
        }
        grant
            .check(
                "customers",
                "reveal",
                &json!({"confirmation":"customers"}),
                false,
            )
            .unwrap();
        assert_eq!(
            grant
                .check("orders", "writable", &enable, false)
                .unwrap_err(),
            "DB_PRODUCTION_CONFIRM"
        );
        grant
            .check("customers", "writable", &enable, false)
            .unwrap();
        assert_eq!(
            grant
                .check("customers", "reveal", &json!({}), false)
                .unwrap_err(),
            "DB_PRODUCTION_CONFIRM"
        );
        grant
            .check("customers", "query", &Value::Null, false)
            .unwrap();
        assert!(grant
            .check("customers", "commit", &Value::Null, false)
            .is_err());
        assert!(grant.update(true) > epoch_ms(SystemTime::now()));
        grant
            .check("customers", "apply", &Value::Null, true)
            .unwrap();
        for expired in [
            (Instant::now(), SystemTime::now() + WINDOW),
            (Instant::now() + WINDOW, SystemTime::now()),
        ] {
            grant.0 = Some(expired);
            for op in [
                "query",
                "explain",
                "table",
                "preview",
                "apply",
                "commit",
                "insert",
                "delete",
                "replace",
                "preflight",
            ] {
                assert_eq!(
                    grant
                        .check("customers", op, &Value::Null, true)
                        .unwrap_err(),
                    "DB_PRODUCTION_EXPIRED",
                    "{op}"
                );
            }
            for op in ["rollback", "browse", "documentQuery"] {
                grant.check("customers", op, &Value::Null, true).unwrap();
            }
            grant.check("customers", "writable", &enable, true).unwrap();
            grant
                .check("customers", "writable", &json!({"enabled":false}), true)
                .unwrap();
        }
        assert_eq!(grant.update(false), 0);
        assert!(grant
            .check("customers", "apply", &Value::Null, true)
            .is_err());
    }

    #[test]
    fn history_is_local_bounded_and_never_echoes_untrusted_request_text() {
        let audit = Audit::default();
        for _ in 0..300 {
            audit.record("one", "query", true);
        }
        audit.record("two", "delete", false);
        audit.record("two", "SELECT password FROM users", false);
        let items = audit.list("two");
        assert_eq!(audit.list("one").as_array().unwrap().len(), 255);
        assert_eq!(items.as_array().unwrap().len(), 1);
        assert_eq!(items[0]["action"], "delete");
        assert_eq!(items[0]["success"], false);
        assert_eq!(items[0].as_object().unwrap().len(), 3);
    }
}
