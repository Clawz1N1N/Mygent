use super::*;

pub fn panel(s: &State) -> El {
    if let Some(plan) = &s.cloud.plan {
        return review::panel(s, plan);
    }
    let t = tok::theme(s.dark);
    let p = &s.cloud;
    let b = &s.chats[s.active].backup;
    let label = |v: &str| text(v.to_owned()).wrap().color(t.text);
    let mut body=col().w_full().gap(10.)
     .child(label("Encrypted backups · this chat"))
     .child(label("Shared format · Mygent/ · Encrypted chats and optional settings. Use a service token or a WebDAV folder. The address stays on this device. Unlock after restart unless local credentials are configured."))
     .child(label(&p.status));
    if let Some((_, error)) = p.blocked.get(&b.id) {
        body = body.child(label(&format!("This chat needs attention · {error}")))
    } else if !p.blocked.is_empty() {
        body = body.child(label(&format!(
            "{} other backups paused. Check again to retry.",
            p.blocked.len()
        )))
    }
    if let Some(a) = &p.access {
        body = body.child(label(&a.base));
        if !p.busy {
            body = body
                .child(button(
                    "cloud-project-upload",
                    "Upload projects",
                    false,
                    s.dark,
                    |s| s.plan_local(false),
                ))
                .child(button(
                    "cloud-project-restore",
                    "Restore changes",
                    false,
                    s.dark,
                    |s| s.plan_remote(false),
                ))
                .child(button(
                    "cloud-all",
                    "Browse cloud copies",
                    false,
                    s.dark,
                    |s| s.plan_remote(true),
                ))
                .child(button("cloud-check", "Check again", false, s.dark, |s| {
                    if let Some(a) = s.cloud.access.clone() {
                        s.cloud_job(a, Job::Check, None)
                    }
                }))
                .child(button("cloud-lock", "Lock", false, s.dark, |s| {
                    s.cloud.access = None;
                    s.cloud.index.clear();
                    s.cloud.preview = None;
                    s.cloud.settings = None;
                    s.cloud.status = "Locked".into();
                }))
        }
    } else if !p.busy {
        for (key, title) in [
            ("google", "Google Drive"),
            ("onedrive", "OneDrive"),
            ("dropbox", "Dropbox"),
            ("dav", "WebDAV"),
            ("legacy", "WebDAV · earlier Rune backups"),
        ] {
            body = body.child(button(
                &format!("service-{key}"),
                title,
                p.provider == key || key == "dav" && p.provider.is_empty(),
                s.dark,
                move |s| {
                    if s.cloud.provider != key {
                        s.cloud.provider = key;
                        s.cloud.token = SecretInput::default();
                        s.cloud.pass = SecretInput::default();
                    }
                },
            ))
        }
        if matches!(p.provider, "" | "dav" | "legacy") {
            body = body.child(
                text_input(&p.url, type_::BODY)
                    .key("cloud-url")
                    .w_full()
                    .h(40.)
                    .single_line()
                    .color(t.text)
                    .placeholder("https://…/folder", t.text_secondary)
                    .on_edit(|s: &mut State| &mut s.cloud.url),
            );
        }
        body = body
            .child(
                secret_input(&p.token, type_::BODY)
                    .key("cloud-token")
                    .w_full()
                    .h(40.)
                    .color(t.text)
                    .placeholder(
                        if matches!(p.provider, "" | "dav" | "legacy") {
                            "Bearer token · optional"
                        } else {
                            "Service access token"
                        },
                        t.text_secondary,
                    )
                    .on_secret_edit(|s: &mut State| &mut s.cloud.token),
            )
            .child(
                secret_input(&p.pass, type_::BODY)
                    .key("cloud-pass")
                    .w_full()
                    .h(40.)
                    .color(t.text)
                    .placeholder(
                        "Backup passphrase · at least 12 characters",
                        t.text_secondary,
                    )
                    .on_secret_edit(|s: &mut State| &mut s.cloud.pass),
            )
            .child(button(
                "cloud-unlock",
                "Unlock and check",
                true,
                s.dark,
                State::unlock_cloud,
            ))
    }
    if !p.stored.is_empty() && !p.busy {
        body = body.child(button(
            "cloud-forget",
            "Forget folder and stop startup checks",
            false,
            s.dark,
            |s| {
                if prefs()
                    .set("location", &(String::new(), String::new()))
                    .is_err()
                {
                    s.cloud.status = "Cannot clear saved address.".into();
                    return;
                }
                s.cloud = Panel {
                    open: true,
                    ..Default::default()
                };
            },
        ))
    }
    body=body.child(label("Choose which chat messages, activity records and file copies to back up automatically. These can contain private data. Version history depends on your storage service."))
    .child(label("Keep your passphrase. Lost passphrases cannot be recovered."));
    if !b.id.is_empty() {
        body = body.child(label(&format!("Backup enabled for {}", b.target)));
        if let Some(parts) = &b.include {
            let status = |b| if b { "on" } else { "off" };
            body = body.child(label(&format!(
                "Messages {} · Activity {} · {} files",
                status(parts.transcript),
                status(parts.activity),
                parts.files.len()
            )));
        }
        if p.access.as_ref().is_none_or(|a| a.base != b.target) {
            body = body.child(label("Paused · unlock the original folder to resume."))
        } else if b.previous.is_some() && !p.index.contains_key(&b.id) {
            body = body.child(label("Cloud copy missing. Check the folder or stop and re-enable this chat to start a new copy."))
        }
        body = body.child(button(
            "cloud-toggle",
            "Stop future backups",
            false,
            s.dark,
            State::toggle_cloud,
        ));
    } else if p.access.is_some() {
        body = body.child(button(
            "cloud-toggle",
            "Enable automatic backup for this chat",
            true,
            s.dark,
            |s| s.plan_local(true),
        ));
    }
    if let Some((name, _)) = s.documents.snapshot() {
        body = body
            .child(label(&format!("Saved file · {name}")))
            .child(button(
                "cloud-attach",
                "Include or refresh file copy",
                false,
                s.dark,
                State::attach_code,
            ))
    } else {
        body=body.child(label("To include code, open a saved text file in Files and return here. Same-name saves in Mygent refresh matching included copies. Re-select renamed files and external edits."))
    }
    for (i, (name, _)) in b.code.iter().enumerate() {
        body = body.child(label(name)).child(button(
            &format!("exclude-code-{i}"),
            "Exclude from future copies",
            false,
            s.dark,
            move |s| {
                let b = &mut s.chats[s.active].backup;
                let (name, _) = b.code.remove(i);
                if let Some(mask) = &mut b.include {
                    mask.files.remove(&name);
                }
                b.revision += 1;
                s.save()
            },
        ))
    }
    if !p.busy && p.access.as_ref().is_some_and(|a| storage::modern(&a.base)) {
        body = body.child(label(
            "Settings · appearance and agent prompts marked for cloud backup. Incoming agents require review.",
        ));
        if let Some(e) = p.index.get(storage::SETTINGS) {
            let entry = e.clone();
            body = body.child(button(
                "cloud-read-settings",
                "Review cloud settings",
                false,
                s.dark,
                move |s| {
                    if let Some(a) = s.cloud.access.clone() {
                        s.cloud_job(a, Job::Read(entry.clone()), None)
                    }
                },
            ));
        }
        if let Some(cfg) = &p.settings {
            body = body
                .child(label(&format!(
                    "{} theme · {} shared agents",
                    if cfg.dark { "Dark" } else { "Light" },
                    cfg.agents.len()
                )))
                .child(button(
                    "cloud-apply-settings",
                    "Apply theme and queue agents for review",
                    false,
                    s.dark,
                    |s| {
                        if let Some(cfg) = s.cloud.settings.take() {
                            if let Ok(agents) = s.profiles.stage(cfg.agents) {
                                s.profiles.receive(agents);
                                s.dark = cfg.dark;
                                s.cloud.ack_settings();
                                s.cloud.status = "Settings imported".into();
                                s.save()
                            } else {
                                s.cloud.status = "Could not stage shared agents.".into()
                            }
                        }
                    },
                ));
        }
        if !p.index.contains_key(storage::SETTINGS) || p.settings.is_some() {
            body = body.child(button(
                "cloud-save-settings",
                if p.settings.is_some() {
                    "Replace cloud settings with this device’s preferences"
                } else {
                    "Back up settings"
                },
                false,
                s.dark,
                |s| {
                    if let Some(a) = s.cloud.access.clone() {
                        let cfg = storage::Settings {
                            version: 1,
                            kind: "mygent-settings".into(),
                            dark: s.dark,
                            agents: s.profiles.for_cloud(),
                        };
                        let last = s
                            .cloud
                            .index
                            .get(storage::SETTINGS)
                            .map(|e| e.digest.clone());
                        s.cloud.settings = None;
                        s.cloud_job(a, Job::SaveSettings(cfg, last), None)
                    }
                },
            ))
        }
    }
    if let Some(v) = &p.preview {
        body = body
            .child(label(&format!(
                "{} · {} messages · {} model requests · {} files",
                v.project,
                v.messages.len(),
                v.requests.len(),
                v.code.len()
            )))
            .child(label(
                &v.messages
                    .first()
                    .map(|m| m.content.chars().take(250).collect::<String>())
                    .unwrap_or_default(),
            ))
            .child(button(
                "cloud-restore",
                "Choose items to restore",
                true,
                s.dark,
                |s| {
                    if s.documents.dirty() {
                        s.cloud.status = "Finish editing the current file before importing.".into();
                        return;
                    }
                    if let Some(snap) = s.cloud.preview.take() {
                        let mut plan = review::Plan::new(review::Direction::Restore);
                        plan.add(String::new(), String::new(), snap);
                        s.cloud.plan = Some(plan)
                    }
                },
            ))
            .child(button(
                "cloud-discard",
                "Close preview",
                false,
                s.dark,
                |s| s.cloud.preview = None,
            ));
        for (i, (name, code)) in v.code.iter().enumerate() {
            body = body
                .child(label(&format!("{name} · {} bytes", code.len())))
                .child(button(
                    &format!("review-code-{i}"),
                    "Review in Files",
                    false,
                    s.dark,
                    move |s| {
                        if s.documents.dirty() {
                            s.cloud.status = "Finish editing the current file first.".into();
                            return;
                        }
                        if let Some((name, code)) = s
                            .cloud
                            .preview
                            .as_ref()
                            .and_then(|v| v.code.get(i))
                            .cloned()
                        {
                            s.documents.restore_copy(name, code);
                            s.cloud.open = false;
                        }
                    },
                ))
        }
    }
    if !p.busy {
        for (i, (id, e)) in p.index.iter().enumerate() {
            if id == storage::SETTINGS {
                continue;
            }
            let same = s
                .chats
                .iter()
                .any(|c| c.backup.id == *id && c.backup.previous.as_ref() == Some(&e.digest));
            let status = if same {
                "Current"
            } else if e.pending {
                "Interrupted"
            } else {
                "Available"
            };
            let entry = e.clone();
            body = body
                .child(label(&if storage::modern(&p.stored) {
                    format!("{status} · {} · review to decrypt", e.title)
                } else {
                    format!(
                        "{status} · {} · {} · {} messages",
                        e.project, e.title, e.turns
                    )
                }))
                .child(button(
                    &format!("backup-read-{i}"),
                    "Review backup",
                    false,
                    s.dark,
                    move |s| {
                        if let Some(a) = s.cloud.access.clone() {
                            s.cloud.preview = None;
                            s.cloud_job(a, Job::Read(entry.clone()), None)
                        }
                    },
                ))
        }
    }
    col()
        .grow(1.)
        .h_full()
        .min_w(0.)
        .padding(16.)
        .gap(12.)
        .child(button("cloud-close", "Back to chat", false, s.dark, |s| {
            s.cloud.open = false
        }))
        .child(
            col()
                .grow(1.)
                .min_h(0.)
                .scroll(ScrollSpec::default())
                .child(body),
        )
}
