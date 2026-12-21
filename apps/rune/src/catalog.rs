use super::{El, Provider, State, TextEdit, button, col, row, text, tok, type_};
#[cfg(any(test, not(target_arch = "wasm32")))]
use serde_json::Value;

#[derive(Default)]
pub struct Catalog {
    epoch: u64,
    loading: bool,
    status: String,
    models: Vec<Model>,
    pub effort: String,
}
struct Model {
    id: String,
    options: Vec<(String, String)>,
}
impl Catalog {
    pub fn new(effort: String) -> Self {
        Self {
            effort,
            ..Default::default()
        }
    }
    pub fn reset(&mut self) {
        *self = Self {
            epoch: self.epoch + 1,
            ..Default::default()
        }
    }
    pub fn label(&self, provider: Provider, model: &str) -> String {
        let mut name = provider.name().to_string();
        if !model.is_empty() {
            name.push_str(" · ");
            name.push_str(model)
        }
        if provider == Provider::Codex && !self.effort.is_empty() {
            name.push_str(" · ");
            name.push_str(&self.effort)
        }
        name
    }
}
#[cfg(any(test, not(target_arch = "wasm32")))]
fn parse(p: Provider, data: &Value) -> Vec<Model> {
    let mut list: Vec<Model> = Vec::new();
    let levels = [
        "none", "off", "minimal", "low", "medium", "high", "xhigh", "max",
    ];
    for v in data["models"].as_array().into_iter().flatten().take(500) {
        let Some(id) = v.as_str() else { continue };
        if id.is_empty()
            || id.len() > 120
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._:/+-".contains(&b))
        {
            continue;
        }
        let variant = id.rsplit_once('-').filter(|(base, s)| {
            p == Provider::Antigravity && !base.is_empty() && levels.contains(s)
        });
        let key = variant.map_or(id, |(name, _)| name);
        let i = list.iter().position(|m| m.id == key).unwrap_or_else(|| {
            list.push(Model {
                id: key.into(),
                options: vec![],
            });
            list.len() - 1
        });
        let options = &mut list[i].options;
        if let Some((_, suffix)) = variant {
            if !options.iter().any(|(_, value)| value == id) {
                options.push((suffix.into(), id.into()))
            }
        } else if p == Provider::Codex {
            for e in data["efforts"][id]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                if levels.contains(&e) && !options.iter().any(|(k, _)| k == e) {
                    options.push((e.into(), id.into()))
                }
            }
        } else if p == Provider::Antigravity {
            options.push(("default".into(), id.into()))
        }
    }
    list
}
#[cfg(not(target_arch = "wasm32"))]
fn discover(p: Provider, base: &str) -> Result<(String, Vec<Model>), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .proxy(None)
        .timeout_global(Some(std::time::Duration::from_secs(35)))
        .build()
        .into();
    let post = |key: &str| -> Result<Value, String> {
        let endpoint = "http://127.0.0.1:17347";
        let mut r = agent
            .post(format!("{endpoint}/bridge/{key}"))
            .header("Origin", endpoint)
            .header("X-Mygent-Client", "desktop-v1")
            .send_json(serde_json::json!({}))
            .map_err(|_| "Local subscription host unavailable")?;
        let mut d: Value = r
            .body_mut()
            .with_config()
            .limit(1024 * 1024)
            .read_json()
            .map_err(|_| "Invalid subscription response")?;
        Ok(d["result"].take())
    };
    let (status, models) = if p == Provider::Api {
        let base = base.trim_end_matches('/');
        super::validate_endpoint(base)?;
        let mut req = agent.get(format!("{base}/models"));
        if let (Ok(key), Ok(configured)) = (
            std::env::var("MYGENT_RUNE_API_KEY"),
            std::env::var("MYGENT_RUNE_BASE_URL"),
        ) && configured.trim_end_matches('/') == base
        {
            req = req.header("Authorization", format!("Bearer {key}"));
        }
        let mut res = req
            .call()
            .map_err(|_| "Model discovery failed. Enter the model ID manually.")?;
        let list: Value = res
            .body_mut()
            .with_config()
            .limit(4 * 1024 * 1024)
            .read_json()
            .map_err(|_| "Invalid model catalog")?;
        let ids: Vec<_> = list["data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| m["id"].as_str())
            .collect();
        ("API".into(), serde_json::json!({"models":ids}))
    } else {
        let (who, list) = if p == Provider::Codex {
            ("status", "codex-models")
        } else {
            ("agy-status", "agy-models")
        };
        let account = post(who)?;
        if !matches!(account["login"].as_str(), Some("chatgpt" | "antigravity")) {
            return Err("Sign in with the local Mygent host first.".into());
        }
        let mut status = account["displayName"]
            .as_str()
            .unwrap_or("Signed in")
            .to_owned();
        for key in ["primary", "secondary"] {
            if let Some(used) = account[key]["usedPercent"].as_f64() {
                let window = account[key]["windowDurationMins"]
                    .as_u64()
                    .map(|n| format!("{}m", n))
                    .unwrap_or_else(|| key.into());
                status.push_str(&format!(
                    " · {window} {:.0}% left",
                    (100. - used).clamp(0., 100.)
                ))
            }
        }
        (status, post(list)?)
    };
    let rows = parse(p, &models);
    if rows.is_empty() {
        return Err("No models returned".into());
    }
    Ok((status, rows))
}
impl State {
    pub fn fetch_models(&mut self) {
        #[cfg(not(target_arch = "wasm32"))]
        {
            if self.catalog.loading {
                return;
            }
            self.catalog.loading = true;
            let (epoch, provider, base, handle) = (
                self.catalog.epoch,
                self.provider,
                self.endpoint.clone(),
                self.handle.clone(),
            );
            std::thread::spawn(move || {
                let result = discover(provider, &base);
                handle.update(move |s, _| {
                    if s.catalog.epoch != epoch {
                        return;
                    }
                    let c = &mut s.catalog;
                    c.loading = false;
                    match result {
                        Ok((label, rows)) => {
                            c.models = rows;
                            c.status = label
                        }
                        Err(e) => {
                            c.models.clear();
                            c.status = e
                        }
                    }
                });
            });
        }
    }
}
pub fn panel(s: &State) -> El {
    let c = &s.catalog;
    let t = tok::theme(s.dark);
    if cfg!(target_arch = "wasm32") {
        return col();
    }
    let mut panel = col()
        .w_full()
        .gap(5.)
        .child(button(
            "fetch-models",
            if c.loading {
                "Checking…"
            } else {
                "Fetch models"
            },
            false,
            s.dark,
            State::fetch_models,
        ))
        .child(
            text(c.status.clone())
                .wrap()
                .font(type_::LABEL)
                .color(t.text_secondary),
        );
    for (i, m) in c.models.iter().enumerate() {
        let selected = s.model.text == m.id || m.options.iter().any(|(_, id)| id == &s.model.text);
        let id = m
            .options
            .first()
            .map(|v| v.1.clone())
            .unwrap_or_else(|| m.id.clone());
        panel = panel.child(button(
            &format!("model-{i}"),
            &m.id,
            selected,
            s.dark,
            move |s| {
                s.model = TextEdit::new(id.clone());
                s.catalog.effort.clear();
                s.save()
            },
        ));
        if selected && !m.options.is_empty() {
            for (k, group) in m.options.chunks(3).enumerate() {
                let mut r = row().gap(3.);
                for (j, (e, id)) in group.iter().enumerate() {
                    let chosen = s.model.text == *id
                        && (s.provider != Provider::Codex || s.catalog.effort == *e);
                    let value = e.clone();
                    let id = id.clone();
                    r = r.child(button(
                        &format!("effort-{i}-{k}-{j}"),
                        e,
                        chosen,
                        s.dark,
                        move |s| {
                            s.model = TextEdit::new(id.clone());
                            s.catalog.effort = value.clone();
                            s.save()
                        },
                    ));
                }
                panel = panel.child(r);
            }
        }
    }
    panel
}
#[test]
fn effort_groups_keep_original_ids() {
    let sample =
        serde_json::json!({"models":["alpha-high","alpha-low","beta","a\nb","alpha-high"]});
    let list = parse(Provider::Antigravity, &sample);
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].options.len(), 2);
    assert_eq!(list[0].options[1].1, "alpha-low");
    let codex = parse(
        Provider::Codex,
        &serde_json::json!({"models":["a"],"efforts":{"a":["high","wrong","low"]}}),
    );
    assert_eq!(codex[0].options.len(), 2)
}
