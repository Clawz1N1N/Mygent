use super::{El, Provider, State, TextEdit, button, col, row, text, tok, type_};
use serde_json::Value;

#[derive(Default)]
pub struct Catalog {
    epoch: u64,
    pub(super) loading: bool,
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
fn parse(p: Provider, data: &Value) -> Vec<Model> {
    let mut list: Vec<Model> = Vec::new();
    let mut index = std::collections::HashMap::new();
    let levels = [
        "none", "off", "minimal", "low", "medium", "high", "xhigh", "max",
    ];
    for v in data["models"].as_array().into_iter().flatten() {
        let Some(id) = v.as_str() else { continue };
        if id.is_empty()
            || id.len() > 120
            || !id.bytes().all(|b| {
                b.is_ascii_alphanumeric()
                    || b"._:/+-".contains(&b)
                    || p == Provider::Api && b == b'~'
            })
        {
            continue;
        }
        let variant = id.rsplit_once('-').filter(|(base, s)| {
            p == Provider::Antigravity && !base.is_empty() && levels.contains(s)
        });
        let key = variant.map_or(id, |(name, _)| name);
        let i = *index.entry(key).or_insert_with(|| {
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
        } else if p == Provider::Antigravity && !options.iter().any(|(_, v)| v == id) {
            options.push(("default".into(), id.into()))
        }
    }
    list
}
#[cfg(not(target_arch = "wasm32"))]
fn discover(
    p: Provider,
    base: &str,
    profile: &str,
    key: &str,
) -> Result<(String, Vec<Model>, Option<String>), String> {
    let mut identity = None;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .proxy(None)
        .timeout_global(Some(std::time::Duration::from_secs(35)))
        .build()
        .into();
    let post = |key: &str| -> Result<Value, String> {
        let mut d = super::accounts::host::call(key, profile)?;
        Ok(d["result"].take())
    };
    let (status, models) = if p == Provider::Api {
        let base = base.trim_end_matches('/');
        super::api::validate(base)?;
        let mut req = agent
            .get(format!("{}/models", super::api::catalog_base(base)))
            .header("User-Agent", "Mygent-Rune")
            .header("Accept", "application/json");
        if base == super::api::ANTHROPIC {
            req = req.header("anthropic-version", "2023-06-01");
        }
        if !key.is_empty() {
            req = match base {
                super::api::GEMINI => req.header("x-goog-api-key", key),
                super::api::ANTHROPIC => req.header("x-api-key", key),
                _ => req.header("Authorization", format!("Bearer {key}")),
            };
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
        ("API".into(), super::api::ids(base, &list))
    } else {
        let (who, list) = if p == Provider::Copilot {
            ("copilot-status", "copilot-models")
        } else if p == Provider::Codex {
            ("status", "codex-models")
        } else {
            ("agy-status", "agy-models")
        };
        let account = post(who)?;
        if account["login"].as_str()
            != Some(match p {
                Provider::Codex => "chatgpt",
                Provider::Copilot => "copilot",
                _ => "antigravity",
            })
        {
            return Err("Sign in with the local Mygent host first.".into());
        }
        identity = super::accounts::host::label(&account);
        let mut status = identity.clone().unwrap_or_else(|| "Signed in".into());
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
        for part in account["additional"].as_array().into_iter().flatten() {
            let Some(used) = part["primary"]["usedPercent"].as_f64() else {
                continue;
            };
            let window = match part["primary"]["windowDurationMins"].as_u64() {
                Some(300) => "5h",
                Some(10080) => "week",
                _ => part["primary"]["description"].as_str().unwrap_or(""),
            };
            let name = part["name"].as_str().unwrap_or("Model");
            status.push_str(&format!(
                "\n{name} · {window} {:.0}% left",
                (100. - used).clamp(0., 100.)
            ));
        }
        (status, post(list)?)
    };
    let rows = parse(p, &models);
    if rows.is_empty() {
        return Err("No models returned".into());
    }
    Ok((status, rows, identity))
}
impl State {
    pub fn fetch_models(&mut self) {
        #[cfg(not(target_arch = "wasm32"))]
        if let Some((model, effort)) = self
            .devices
            .loans
            .selection(self.provider, &self.accounts.id(self.provider))
        {
            self.model = TextEdit::new(&model);
            self.catalog.effort = effort;
            return;
        }
        if self.provider != Provider::Api
            && (cfg!(any(target_os = "android", target_os = "ios"))
                || self.accounts.id(self.provider).starts_with('@'))
        {
            return;
        }
        #[cfg(target_arch = "wasm32")]
        {
            if self.catalog.loading || self.endpoint.is_empty() {
                return;
            }
            self.catalog.loading = true;
            let (epoch, base, key, h) = (
                self.catalog.epoch,
                self.endpoint.clone(),
                self.api.key(&self.endpoint),
                self.handle.clone(),
            );
            wasm_bindgen_futures::spawn_local(async move {
                let data = super::api::request(&base, &key, "")
                    .await
                    .map(|v| parse(Provider::Api, &super::api::ids(&base, &v)));
                h.update(move |s, _| {
                    if s.catalog.epoch != epoch {
                        return;
                    }
                    s.catalog.loading = false;
                    s.catalog.models.clear();
                    match data {
                        Ok(models) => {
                            s.catalog.status = format!("{} models", models.len());
                            s.catalog.models = models;
                        }
                        Err(e) => s.catalog.status = e,
                    }
                });
            });
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            if self.catalog.loading || self.accounts.pending {
                return;
            }
            self.catalog.loading = true;
            let (epoch, provider, base, handle) = (
                self.catalog.epoch,
                self.provider,
                self.endpoint.clone(),
                self.handle.clone(),
            );
            let profile = self.accounts.id(provider);
            let key = if provider == Provider::Api {
                self.api.key(&base)
            } else {
                String::new()
            };
            std::thread::spawn(move || {
                use super::accounts::{host, valid};
                let available = if matches!(provider, Provider::Api | Provider::Copilot) {
                    vec![]
                } else {
                    host::call(&host::key(provider, "profiles", ""), "")
                        .ok()
                        .and_then(|v| v["profiles"].as_array().cloned())
                        .unwrap_or_default()
                        .into_iter()
                        .filter_map(|v| {
                            v.as_str()
                                .filter(|s| !s.is_empty() && valid(s))
                                .map(String::from)
                        })
                        .collect()
                };
                let result = discover(provider, &base, &profile, &key);
                handle.update(move |s, _| {
                    if s.catalog.epoch != epoch {
                        return;
                    }
                    s.accounts.available = available;
                    let c = &mut s.catalog;
                    c.loading = false;
                    match result {
                        Ok((label, rows, identity)) => {
                            c.models = rows;
                            c.status = label;
                            if let Some(name) = identity {
                                s.accounts
                                    .labels
                                    .insert(format!("{}/{profile}", provider.name()), name);
                                s.save()
                            }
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
    if s.provider != Provider::Api
        && (cfg!(any(target_os = "android", target_os = "ios"))
            || s.accounts.id(s.provider).starts_with('@'))
    {
        return col();
    }
    if cfg!(target_arch = "wasm32") && s.endpoint.is_empty() {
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
    if s.provider == Provider::Api && s.endpoint.trim_end_matches('/') == super::api::CLINE {
        panel = panel.child(button("cline-pass-models", "ClinePass · documented IDs", false, s.dark, |s| {
            if s.provider != Provider::Api || s.endpoint.trim_end_matches('/') != super::api::CLINE { return }
            let slugs: Vec<_> = super::api::CLINE_PASS.iter().map(|id| format!("cline-pass/{id}")).collect();
            s.catalog.reset();
            s.catalog.models = parse(Provider::Api, &serde_json::json!({"models":slugs}));
            s.catalog.status = "ClinePass · subscription required. Access is not verified. Fetch models for usage-based billing.".into();
        }));
    }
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
#[cfg(not(target_arch = "wasm32"))]
#[ignore = "GET public OpenCode and Cline model listings without a key"]
fn live_direct_provider_catalogs() {
    for base in [
        "https://opencode.ai/inference/go/openai/v1",
        "https://opencode.ai/inference/openai/v1",
        super::api::CLINE,
    ] {
        let (_, rows, _) =
            discover(Provider::Api, base, "", "").unwrap_or_else(|e| panic!("{base}: {e}"));
        assert!(!rows.is_empty());
        println!("{base}: {} chat models", rows.len());
    }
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

#[test]
fn large_catalog_preserves_provider_order_and_last_model() {
    let models: Vec<_> = (0..1500).map(|i| format!("model-{i}")).collect();
    let rows = parse(Provider::Api, &serde_json::json!({"models":models}));
    assert_eq!(rows.len(), 1500);
    assert_eq!(rows.last().unwrap().id, "model-1499");
}
