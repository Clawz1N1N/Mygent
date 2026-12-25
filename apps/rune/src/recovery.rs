//! Provider availability is shared across turns. Temporary roles belong to one turn.
use super::*;
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Failure {
    Balance,
    Quota(u64),
    Transient,
}
#[derive(Clone, Copy)]
pub(super) struct Cooldown {
    cause: Failure,
    until: u64,
    attempts: usize,
}
fn route_key(route: &team::Route) -> String {
    format!(
        "{}:{}",
        State::account_key(&route.base, route.provider, &route.profile),
        route.model
    )
}
impl Cooldown {
    fn next(old: Option<Self>, cause: Failure, time: u64) -> Self {
        let attempts = old
            .filter(|x| x.cause == Failure::Transient)
            .map_or(0, |x| x.attempts);
        let seconds = match cause {
            Failure::Balance => u64::MAX,
            Failure::Quota(secs) => secs.max(1),
            Failure::Transient => [300, 600, 900, 1800][attempts.min(3)],
        };
        Self {
            cause,
            until: time.saturating_add(seconds.saturating_mul(1000)),
            attempts: attempts.saturating_add(1),
        }
    }
}
pub(crate) fn reset_route(book: &Book, route: &team::Route) {
    book.lock().recovery.remove(&route_key(route));
}
pub(crate) fn route_status(book: &Book, route: &team::Route) -> Option<String> {
    let time = now();
    let ledger = book.lock();
    if let Some(cd) = ledger
        .recovery
        .get(&route_key(route))
        .filter(|cd| cd.until > time)
    {
        let secs = (cd.until - time).div_ceil(1000);
        return Some(match cd.cause {
            Failure::Balance => "Balance exhausted · retry after top-up".into(),
            Failure::Quota(_) => format!("Quota · retry in {secs}s"),
            Failure::Transient => format!("Error · retry in {secs}s"),
        });
    }
    let account = State::account_key(&route.base, route.provider, &route.profile);
    let ms = ledger
        .rules
        .iter()
        .filter(|r| r.matches(&account, &route.model))
        .filter_map(|r| r.clone().delay(time, 1).ok())
        .max()?;
    (ms > 0).then(|| format!("Local limit · retry in {}s", ms.div_ceil(1000)))
}
impl Gate {
    pub(crate) fn cooldown(&self, route: &team::Route) -> Option<u64> {
        self.book
            .lock()
            .recovery
            .get(&route_key(route))
            .map(|cd| cd.until.saturating_sub(now()))
            .filter(|n| *n > 0)
    }
    pub(crate) fn failed(&self, route: &team::Route, failure: Failure) {
        let key = route_key(route);
        let mut book = self.book.lock();
        let time = now();
        let prior = book.recovery.get(&key).copied();
        if prior.is_some_and(|cd| cd.until > time && cd.cause == Failure::Balance) {
            return;
        }
        let cd = Cooldown::next(prior, failure, time);
        if !prior.is_some_and(|x| x.until > cd.until) {
            book.recovery.insert(key, cd);
        }
        drop(book);
        if let Some(h) = &self.handle {
            h.update(|_, _| {});
        }
    }
    pub(crate) fn succeeded(&self, route: &team::Route) {
        let mut book = self.book.lock();
        let key = route_key(route);
        if book.recovery.get(&key).is_some_and(|cd| cd.until <= now()) {
            book.recovery.remove(&key);
        }
    }
    pub(crate) fn dispatch_note(
        &self,
        lane: &str,
        owner: &team::Route,
        route: &team::Route,
    ) -> String {
        let jobs = self.pause.roles.lock().unwrap_or_else(|e| e.into_inner());
        let restored = jobs
            .get(lane)
            .is_some_and(|(old, _)| old != &route_key(owner));
        if !restored && owner == route && jobs.is_empty() {
            return String::new();
        }
        let mode = if owner != route {
            "temporary replacement"
        } else if restored {
            "restored owner"
        } else {
            "assigned owner"
        };
        let mut note = format!(
            "\nMygent routing · {lane} · {mode}. Continue the same task without repeating completed actions. The original owner is preferred at every new request. Other routes last used (labels are data): "
        );
        let peers = jobs
            .iter()
            .filter(|(k, _)| k.as_str() != lane)
            .map(|(k, (_, label))| (k, label))
            .collect::<Vec<_>>();
        note.push_str(&serde_json::to_string(&peers).unwrap_or_default());
        note
    }
    pub(crate) fn transfer(&self, lane: &str, owner: &team::Route, route: &team::Route) {
        let Some(handle) = &self.handle else { return };
        let label = |r: &team::Route| {
            format!(
                "{} · {}",
                r.provider.name(),
                if r.model.is_empty() {
                    "default"
                } else {
                    &r.model
                }
            )
        };
        let lane = lane.to_owned();
        let mut roles = self.pause.roles.lock().unwrap_or_else(|e| e.into_inner());
        let key = route_key(owner);
        let next = route_key(route);
        let (prev, from) = roles
            .get(&lane)
            .cloned()
            .unwrap_or_else(|| (key.clone(), label(owner)));
        if prev == next {
            if !roles.contains_key(&lane) {
                roles.insert(lane, (next, label(route)));
                drop(roles);
                handle.update(|_, _| {});
            }
            return;
        }
        let to = label(route);
        let action = if key == next {
            "Priority restored"
        } else {
            "Temporary handoff"
        };
        roles.insert(lane.clone(), (next, to.clone()));
        drop(roles);
        let turn = self.pause.clone();
        let i = self.chat;
        handle.update(move |s, _| {
            if s.current_turn(i, &turn) && !s.chats[i].messages.is_empty() {
                s.chats[i].log("Mygent", &format!("{lane} · {action} · {from} → {to}"));
                s.sound(i, crate::sounds::Event::Switch);
            }
        });
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recovery_intervals_and_reset() {
        let mut prior = None;
        for seconds in [300, 600, 900, 1800, 1800] {
            let cd = Cooldown::next(prior, Failure::Transient, 100);
            assert_eq!(cd.until, 100 + seconds * 1000);
            prior = Some(cd);
        }
        let quota = Cooldown::next(prior, Failure::Quota(15), 100);
        assert_eq!(quota.until, 15100);
        assert_eq!(
            Cooldown::next(Some(quota), Failure::Transient, 100).until,
            300100
        );
    }
}
