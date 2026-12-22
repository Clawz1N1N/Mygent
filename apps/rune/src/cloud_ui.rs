use super::*;

pub fn panel(s: &State) -> El {
    let t = tok::theme(s.dark);
    let p = &s.cloud;
    let b = &s.chats[s.active].backup;
    let label = |v: &str| text(v.to_owned()).wrap().color(t.text);
    let mut body=col().w_full().gap(10.)
     .child(label("Encrypted backups · this chat"))
     .child(label("Use a WebDAV folder you control. Mygent creates a Mygent subfolder and checks it at startup. The address stays on this device. Credentials are session only. Never put secrets in the URL."))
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
                .child(button("cloud-check", "Check again", false, s.dark, |s| {
                    if let Some(a) = s.cloud.access.clone() {
                        s.cloud_job(a, Job::Check, None)
                    }
                }))
                .child(button("cloud-lock", "Lock", false, s.dark, |s| {
                    s.cloud.access = None;
                    s.cloud.index.clear();
                    s.cloud.preview = None;
                    s.cloud.status = "Locked".into();
                }))
        }
    } else if !p.busy {
        body = body
            .child(
                text_input(&p.url, type_::BODY)
                    .key("cloud-url")
                    .w_full()
                    .h(40.)
                    .single_line()
                    .color(t.text)
                    .placeholder("https://…/folder", t.text_secondary)
                    .on_edit(|s: &mut State| &mut s.cloud.url),
            )
            .child(
                secret_input(&p.token, type_::BODY)
                    .key("cloud-token")
                    .w_full()
                    .h(40.)
                    .color(t.text)
                    .placeholder("Bearer token · optional", t.text_secondary)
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
    body=body.child(label("Automatic backups include this chat, assistant reports, recorded prompts, token counts and selected file copies. These can contain private data. Earlier encrypted versions remain on the server."))
    .child(label("Keep your passphrase. Lost passphrases cannot be recovered."));
    if !b.id.is_empty() {
        body = body.child(label(&format!("Backup enabled for {}", b.target)));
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
            State::toggle_cloud,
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
                b.code.remove(i);
                b.revision += 1;
                s.save()
            },
        ))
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
                "Import as a new, inactive copy",
                true,
                s.dark,
                |s| {
                    if s.documents.dirty() {
                        s.cloud.status = "Finish editing the current file before importing.".into();
                        return;
                    }
                    if let Some(snap) = s.cloud.preview.take() {
                        s.chats.push(snap.restore());
                        s.cloud.open = false;
                        s.switch(s.chats.len() - 1)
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
                .child(label(&format!(
                    "{status} · {} · {} · {} messages",
                    e.project, e.title, e.turns
                )))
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
