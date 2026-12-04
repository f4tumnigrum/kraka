export type MessageKey =
  | "act.addp.add"
  | "act.addp.choose_folder"
  | "act.addp.clone_here"
  | "act.addp.close"
  | "act.addp.create"
  | "act.addp.create_add"
  | "act.addp.create_clone"
  | "act.addp.next"
  | "act.addp.open"
  | "act.addp.up"
  | "act.addp.use_folder"
  | "act.agents.all"
  | "act.agents.answer"
  | "act.agents.back"
  | "act.agents.bring_back"
  | "act.agents.fewer"
  | "act.agents.parent"
  | "act.agents.search"
  | "act.agents.stop"
  | "act.agents.stop_all"
  | "act.ask.approve_plan"
  | "act.ask.collapse"
  | "act.ask.done"
  | "act.ask.expand"
  | "act.ask.next"
  | "act.ask.next_question"
  | "act.ask.previous"
  | "act.ask.remind"
  | "act.ask.revise_plan"
  | "act.ask.send_again"
  | "act.cmd.appearance.mode"
  | "act.cmd.conversation.archive"
  | "act.cmd.conversation.attention"
  | "act.cmd.conversation.jump"
  | "act.cmd.conversation.jump_all"
  | "act.cmd.conversation.new"
  | "act.cmd.conversation.new_in_project"
  | "act.cmd.conversation.next"
  | "act.cmd.conversation.pin"
  | "act.cmd.conversation.previous"
  | "act.cmd.conversation.settle"
  | "act.cmd.focus.next"
  | "act.cmd.focus.previous"
  | "act.cmd.keys.open"
  | "act.cmd.list.archived"
  | "act.cmd.list.search"
  | "act.cmd.navigation.back"
  | "act.cmd.navigation.forward"
  | "act.cmd.project.add"
  | "act.cmd.settings.open"
  | "act.cmd.sidebar.toggle"
  | "act.cmd.tab.close"
  | "act.cmd.tab.last"
  | "act.cmd.tab.new"
  | "act.cmd.tab.next"
  | "act.cmd.tab.previous"
  | "act.cmd.tab.reopen"
  | "act.cmd.tab.select"
  | "act.cmd.tab.select_all"
  | "act.common.cancel"
  | "act.common.copy_id"
  | "act.common.retry"
  | "act.common.undo"
  | "act.composer.attach"
  | "act.composer.clear"
  | "act.composer.detach"
  | "act.composer.model"
  | "act.composer.send"
  | "act.conn.copy_details"
  | "act.creation.dismiss"
  | "act.ctx.compact"
  | "act.ctxw.compact"
  | "act.desk.keep"
  | "act.desk.open"
  | "act.desk.restart"
  | "act.desk.stop"
  | "act.dev.allow"
  | "act.dev.connect"
  | "act.dev.decline"
  | "act.dev.forget"
  | "act.dev.more"
  | "act.dev.new_invite"
  | "act.dev.reach.certificates"
  | "act.dev.reach.install"
  | "act.dev.reach.sign_in"
  | "act.dev.rename"
  | "act.dev.revoke"
  | "act.dev.stop_invite"
  | "act.exec.add"
  | "act.exec.add_confirm"
  | "act.exec.add_variable"
  | "act.exec.back"
  | "act.exec.check_again"
  | "act.exec.close"
  | "act.exec.copy"
  | "act.exec.forget"
  | "act.exec.get"
  | "act.exec.hide_account"
  | "act.exec.open"
  | "act.exec.remove_variable"
  | "act.exec.show_account"
  | "act.exec.sign_in"
  | "act.exec.sign_in_browser"
  | "act.exec.sign_in_code"
  | "act.exec.switch_account"
  | "act.exec.turn_off"
  | "act.exec.turn_on"
  | "act.fork"
  | "act.frame.app_menu"
  | "act.frame.resize_sidebar"
  | "act.frame.toggle_sidebar"
  | "act.handoff.switch_now"
  | "act.input.queue"
  | "act.keys.add"
  | "act.keys.add_for"
  | "act.keys.by_keys"
  | "act.keys.remove"
  | "act.keys.replace"
  | "act.keys.reset"
  | "act.keys.restore_none"
  | "act.keys.restore_to"
  | "act.keys.undo"
  | "act.list.archive"
  | "act.list.clear_search"
  | "act.list.dismiss"
  | "act.list.new"
  | "act.list.pin"
  | "act.list.project.add"
  | "act.list.remove"
  | "act.list.remove_confirm"
  | "act.list.rename"
  | "act.list.unarchive"
  | "act.list.unpin"
  | "act.look.reset"
  | "act.look.theme.confirm_remove"
  | "act.look.theme.copy"
  | "act.look.theme.edit"
  | "act.look.theme.import_theme"
  | "act.look.theme.importing.open"
  | "act.look.theme.importing.save"
  | "act.look.theme.more"
  | "act.look.theme.next"
  | "act.look.theme.previous"
  | "act.look.theme.remove"
  | "act.look.theme.rename"
  | "act.look.theme.save"
  | "act.look.typography.reset_role"
  | "act.look.undo"
  | "act.look.wallpaper.add"
  | "act.look.wallpaper.clear"
  | "act.look.wallpaper.remove"
  | "act.look.wallpaper.use"
  | "act.mach.add"
  | "act.mach.approve"
  | "act.mach.continue"
  | "act.mach.done"
  | "act.mach.more"
  | "act.mach.remove"
  | "act.mach.rename"
  | "act.mach.update"
  | "act.menu.about"
  | "act.menu.actual_size"
  | "act.menu.add_to_dictionary"
  | "act.menu.close.mac"
  | "act.menu.close.other"
  | "act.menu.copy.mac"
  | "act.menu.copy.other"
  | "act.menu.cut"
  | "act.menu.delete"
  | "act.menu.dev_tools"
  | "act.menu.edit"
  | "act.menu.file"
  | "act.menu.front"
  | "act.menu.full_screen.mac"
  | "act.menu.full_screen.other"
  | "act.menu.hide"
  | "act.menu.hide_others"
  | "act.menu.look_up"
  | "act.menu.minimize"
  | "act.menu.paste"
  | "act.menu.paste_and_match_style"
  | "act.menu.quit.mac"
  | "act.menu.quit.other"
  | "act.menu.quit.windows"
  | "act.menu.redo"
  | "act.menu.reload.mac"
  | "act.menu.reload.other"
  | "act.menu.select_all"
  | "act.menu.services"
  | "act.menu.show_all"
  | "act.menu.speech"
  | "act.menu.start_speaking"
  | "act.menu.stop_speaking"
  | "act.menu.undo"
  | "act.menu.view.mac"
  | "act.menu.view.other"
  | "act.menu.window"
  | "act.menu.zoom"
  | "act.menu.zoom_in"
  | "act.menu.zoom_out"
  | "act.notify.open_settings"
  | "act.notify.test"
  | "act.pair.request"
  | "act.pair.resume"
  | "act.pair.trust"
  | "act.pair.use_link"
  | "act.pairx.hide_full"
  | "act.pairx.reload"
  | "act.pairx.show_full"
  | "act.pairx.start_over"
  | "act.project.copy_path"
  | "act.project.more"
  | "act.project.remove_confirm"
  | "act.project.remove_more"
  | "act.project.rename_more"
  | "act.queue.collapse"
  | "act.queue.expand"
  | "act.queue.resume"
  | "act.queue.save"
  | "act.recent.more"
  | "act.repo.branch"
  | "act.repo.close_panel"
  | "act.repo.create_branch"
  | "act.repo.dismiss"
  | "act.repo.link"
  | "act.repo.open_pull"
  | "act.repo.pull_behind"
  | "act.repo.pull_request"
  | "act.repo.push"
  | "act.repo.resize_panel"
  | "act.repo.scope"
  | "act.repo.see_branch"
  | "act.repo.select_file"
  | "act.repo.short.commit"
  | "act.repo.short.commit_push"
  | "act.repo.short.commit_push_pull"
  | "act.repo.short.pull_request"
  | "act.repo.short.push"
  | "act.repo.short.push_pull"
  | "act.repo.unlink"
  | "act.repo.view_log"
  | "act.set.back"
  | "act.set.restore"
  | "act.set.restore_row"
  | "act.start.add_project"
  | "act.start.base"
  | "act.start.pick_project"
  | "act.start.place"
  | "act.start.project"
  | "act.start.without_project"
  | "act.tabs.close_after"
  | "act.tabs.close_others"
  | "act.tabs.open"
  | "act.threads.copy_link"
  | "act.threads.earlier"
  | "act.threads.many"
  | "act.threads.move_down"
  | "act.threads.move_up"
  | "act.threads.scope"
  | "act.threads.settle"
  | "act.threads.show_archived"
  | "act.threads.snooze"
  | "act.threads.snooze_custom"
  | "act.threads.snooze_hour"
  | "act.threads.snooze_hours"
  | "act.threads.snooze_tomorrow"
  | "act.threads.snooze_week"
  | "act.threads.unsettle"
  | "act.threads.wake"
  | "act.tl.approve"
  | "act.tl.approve_persistent"
  | "act.tl.approve_project"
  | "act.tl.approve_session"
  | "act.tl.copy_message"
  | "act.tl.decline"
  | "act.tl.edit_from_here"
  | "act.tl.edit_queued"
  | "act.tl.force_stop"
  | "act.tl.latest"
  | "act.tl.more_choices"
  | "act.tl.open_thread"
  | "act.tl.remove_queued"
  | "act.tl.revert_files"
  | "act.tl.save_secret"
  | "act.tl.send_now"
  | "act.tl.submit"
  | "act.tl.tool.copy_command"
  | "act.tl.tool.copy_output"
  | "act.tl.tool.open_link"
  | "act.tl.view_changes"
  | "act.turn.interrupt"
  | "enum.ConvPlace.new_worktree"
  | "enum.ConvPlace.primary"
  | "enum.ForgeProblem.forbidden"
  | "enum.ForgeProblem.hostNotConfigured"
  | "enum.ForgeProblem.loginExpired"
  | "enum.ForgeProblem.noRemote"
  | "enum.ForgeProblem.notLoggedIn"
  | "enum.ForgeProblem.notVisible"
  | "enum.ForgeProblem.rateLimited"
  | "enum.ForgeProblem.rootUnavailable"
  | "enum.ForgeProblem.toolMissing"
  | "enum.ForgeProblem.unexpectedResponse"
  | "enum.ForgeProblem.unreachable"
  | "enum.ForgeProblem.unsupportedRemote"
  | "enum.PermissionMode.ask"
  | "enum.PermissionMode.edits"
  | "enum.PermissionMode.open"
  | "enum.SwitchRefusal.inputTooLarge"
  | "enum.SwitchRefusal.invalidState"
  | "enum.SwitchRefusal.sourceUnavailable"
  | "enum.SwitchRefusal.targetUnavailable"
  | "enum.SwitchRefusal.unsupported"
  | "err.auth.daemon_proof_invalid"
  | "err.auth.device_expired"
  | "err.auth.device_revoked"
  | "err.auth.peer_rejected"
  | "err.auth.proof_invalid"
  | "err.auth.restricted_constraint"
  | "err.binding.executor_disabled"
  | "err.binding.executor_unavailable"
  | "err.binding.executor_unavailable/disabled"
  | "err.binding.executor_unavailable/not_logged_in"
  | "err.conv.not_found"
  | "err.conv.rewind_target_invalid"
  | "err.conv.turn_active"
  | "err.daemon.busy"
  | "err.daemon.not_running"
  | "err.daemon.unresponsive"
  | "err.exec.duplicate_variable"
  | "err.exec.missing_secret"
  | "err.exec.no_endpoint"
  | "err.exec.program_not_found"
  | "err.exec.reserved_variable"
  | "err.exec.round_running"
  | "err.exec.unknown_agent"
  | "err.exec.unknown_model"
  | "err.forge.busy"
  | "err.forge.forbidden"
  | "err.forge.foreignLocator"
  | "err.forge.hostNotConfigured"
  | "err.forge.invalidLocator"
  | "err.forge.loginExpired"
  | "err.forge.noRemote"
  | "err.forge.notLoggedIn"
  | "err.forge.notVisible"
  | "err.forge.rateLimited"
  | "err.forge.rootUnavailable"
  | "err.forge.shared"
  | "err.forge.toolMissing"
  | "err.forge.unexpectedResponse"
  | "err.forge.unreachable"
  | "err.forge.unsupportedRemote"
  | "err.fs.denied"
  | "err.fs.not_a_dir"
  | "err.fs.not_a_file"
  | "err.fs.not_found"
  | "err.fs.stale"
  | "err.generic.expired"
  | "err.generic.final"
  | "err.generic.retryable"
  | "err.git.branchExists"
  | "err.git.branchUnavailable"
  | "err.git.detached_head"
  | "err.git.invalidRef"
  | "err.git.localChanges"
  | "err.git.notFastForward"
  | "err.git.observationFailed"
  | "err.git.repositoryUnavailable"
  | "err.git.upstreamUnavailable"
  | "err.handoff.preview_stale"
  | "err.log.intervened"
  | "err.mode.delegation"
  | "err.mode.executor"
  | "err.mode.grant"
  | "err.mode.session"
  | "err.pair.expired"
  | "err.project.not_active"
  | "err.project.round_running"
  | "err.project.scratch_fixed"
  | "err.project.thread_count_changed"
  | "err.project.version_conflict"
  | "err.proto.cmd_conflict"
  | "err.proto.cmd_outcome_unknown"
  | "err.proto.invalid_params"
  | "err.proto.unavailable"
  | "err.proto.version_unsupported"
  | "err.queue.changed"
  | "err.queue.mismatch"
  | "err.queue.not_held"
  | "err.setting.not_settable"
  | "err.setting.unknown_key"
  | "err.subagent.child_not_found"
  | "err.sync.not_subscribed"
  | "err.tool.not_text"
  | "err.turn.input_invalid"
  | "err.turn.not_active"
  | "err.turn.not_found"
  | "err.turn.not_queued"
  | "err.usage.query_too_large"
  | "err.workspace.change_not_found"
  | "err.workspace.cleaned"
  | "err.workspace.not_active"
  | "err.workspace.path_denied"
  | "err.workspace.path_outside_root"
  | "local.client.client_too_old"
  | "local.client.code_reused"
  | "local.client.connection_lost"
  | "local.client.daemon_too_old"
  | "local.client.desktop.core_crash_loop"
  | "local.client.desktop.core_unavailable"
  | "local.client.desktop.editor_not_found"
  | "local.client.env_changed"
  | "local.client.identity_changed"
  | "local.client.integrity_mismatch"
  | "local.client.needs_pairing"
  | "local.client.offline"
  | "local.client.pairing_abandoned"
  | "local.client.pairing_refused"
  | "local.client.pairing_waiting"
  | "local.client.scope_denied"
  | "local.client.scope_removed"
  | "local.client.tier_insufficient"
  | "local.client.tls_mismatch"
  | "local.generic"
  | "local.threads.conflict"
  | "local.threads.invalid"
  | "local.web.catalog_changed"
  | "local.web.insecure_context"
  | "local.web.key_unusable"
  | "local.web.maybe_lost"
  | "local.web.origin_mismatch"
  | "local.web.pair_bad_code"
  | "local.web.storage_unavailable"
  | "say.about.desktop"
  | "say.about.os.linux"
  | "say.about.os.mac"
  | "say.about.os.other"
  | "say.about.os.windows"
  | "say.about.platform"
  | "say.about.version"
  | "say.about.web"
  | "say.addp.adding"
  | "say.addp.branch"
  | "say.addp.choosing"
  | "say.addp.creates"
  | "say.addp.crumbs"
  | "say.addp.destination"
  | "say.addp.empty_folder"
  | "say.addp.filter_placeholder"
  | "say.addp.git_init"
  | "say.addp.group.recent"
  | "say.addp.group.sources"
  | "say.addp.is_git"
  | "say.addp.is_project"
  | "say.addp.in_folder"
  | "say.addp.key.back"
  | "say.addp.key.complete"
  | "say.addp.key.enter"
  | "say.addp.key.here"
  | "say.addp.key.move"
  | "say.addp.key.row"
  | "say.addp.key.select"
  | "say.addp.key.typed"
  | "say.addp.key.up"
  | "say.addp.keys"
  | "say.addp.location"
  | "say.addp.looking"
  | "say.addp.name_label"
  | "say.addp.no_folder_match"
  | "say.addp.no_match"
  | "say.addp.path_label"
  | "say.addp.place.home"
  | "say.addp.place.project"
  | "say.addp.place.projects"
  | "say.addp.place.recent"
  | "say.addp.place.root"
  | "say.addp.places_label"
  | "say.addp.reading"
  | "say.addp.relation.contains"
  | "say.addp.relation.inside"
  | "say.addp.repo_label"
  | "say.addp.repo_placeholder"
  | "say.addp.source.github"
  | "say.addp.source.github_hint"
  | "say.addp.source.local"
  | "say.addp.source.local_hint"
  | "say.addp.source.new"
  | "say.addp.source.new_hint"
  | "say.addp.source.url"
  | "say.addp.source.url_hint"
  | "say.addp.sources_placeholder"
  | "say.addp.target"
  | "say.addp.title"
  | "say.addp.visibility.internal"
  | "say.addp.visibility.private"
  | "say.addp.visibility.public"
  | "say.addp.yours"
  | "say.agents.active"
  | "say.agents.asks"
  | "say.agents.asks_you"
  | "say.agents.brought"
  | "say.agents.ceiling"
  | "say.agents.ended"
  | "say.agents.from"
  | "say.agents.from_unknown"
  | "say.agents.isolated"
  | "say.agents.more_ended"
  | "say.agents.more_queued"
  | "say.agents.more_replies"
  | "say.agents.native"
  | "say.agents.no_match"
  | "say.agents.reply"
  | "say.agents.reply_from"
  | "say.agents.title"
  | "say.agents.unfinished"
  | "say.agents.via"
  | "say.agents.wants_run"
  | "say.agents.wants_secret"
  | "say.ask.approval"
  | "say.ask.label"
  | "say.ask.limit"
  | "say.ask.page"
  | "say.ask.plan"
  | "say.ask.question"
  | "say.ask.resets"
  | "say.ask.review"
  | "say.ask.secret"
  | "say.ask.uncertain_note"
  | "say.clock.auto"
  | "say.clock.example"
  | "say.clock.h12"
  | "say.clock.h24"
  | "say.clock.title"
  | "say.composer.binding"
  | "say.composer.commands"
  | "say.composer.compact_hint"
  | "say.composer.effort"
  | "say.composer.effort_default"
  | "say.composer.effort_level.high"
  | "say.composer.effort_level.low"
  | "say.composer.effort_level.max"
  | "say.composer.effort_level.medium"
  | "say.composer.effort_level.minimal"
  | "say.composer.effort_level.xhigh"
  | "say.composer.files"
  | "say.composer.full_access_title"
  | "say.composer.label"
  | "say.composer.mode.ask"
  | "say.composer.mode.edits"
  | "say.composer.mode.open"
  | "say.composer.model"
  | "say.composer.no_match"
  | "say.composer.option.fast"
  | "say.composer.option.thinking"
  | "say.composer.placeholder"
  | "say.composer.placeholder_new"
  | "say.composer.policy"
  | "say.composer.rename_hint"
  | "say.composer.search"
  | "say.composer.stopping"
  | "say.composer.too_long"
  | "say.conn.connected"
  | "say.conn.connecting"
  | "say.conn.draining"
  | "say.conn.local"
  | "say.conn.offline"
  | "say.conn.reconnecting"
  | "say.conn.reconnecting_now"
  | "say.conn.remote"
  | "say.conn.safe_mode"
  | "say.conn.start_failed"
  | "say.conn.stopping"
  | "say.creation.cancelled"
  | "say.creation.cancelled_short"
  | "say.creation.failed"
  | "say.creation.failed_short"
  | "say.creation.label"
  | "say.creation.percent"
  | "say.creation.stage.cloning"
  | "say.creation.stage.initializing"
  | "say.creation.stage.queued"
  | "say.creation.stage.registering"
  | "say.creation.stage.validating"
  | "say.creation.stage.verifying"
  | "say.creation.stage.writing"
  | "say.ctxw.about"
  | "say.ctxw.auto"
  | "say.ctxw.compact_does"
  | "say.ctxw.tip"
  | "say.ctxw.tip_about"
  | "say.ctxw.word"
  | "say.desk.ask"
  | "say.desk.ask_detail"
  | "say.desk.running"
  | "say.desk.waiting"
  | "say.dev.check_code"
  | "say.dev.expired"
  | "say.dev.expires_minutes"
  | "say.dev.expires_seconds"
  | "say.dev.forget_body"
  | "say.dev.forget_body_local"
  | "say.dev.forget_title"
  | "say.dev.full_access"
  | "say.dev.full_access_off"
  | "say.dev.full_access_on"
  | "say.dev.idle_after"
  | "say.dev.idle_exit"
  | "say.dev.idle_exit_body"
  | "say.dev.idle_never"
  | "say.dev.label"
  | "say.dev.list"
  | "say.dev.loopback_only"
  | "say.dev.network_only"
  | "say.dev.never_seen"
  | "say.dev.no_address"
  | "say.dev.none"
  | "say.dev.online"
  | "say.dev.pair_again"
  | "say.dev.paired_as"
  | "say.dev.reach"
  | "say.dev.reach.at"
  | "say.dev.reach.off"
  | "say.dev.reach.on"
  | "say.dev.reach.starting"
  | "say.dev.reach.unavailable"
  | "say.dev.renews"
  | "say.dev.renews_on"
  | "say.dev.requests"
  | "say.dev.revoke_body"
  | "say.dev.revoke_title"
  | "say.dev.scan"
  | "say.dev.seen"
  | "say.dev.tailnet_only"
  | "say.dev.this_device"
  | "say.dev.unnamed"
  | "say.dev.wants"
  | "say.exec.add.added"
  | "say.exec.add.adding"
  | "say.exec.add.agents"
  | "say.exec.add.another"
  | "say.exec.add.back"
  | "say.exec.add.command"
  | "say.exec.add.command_line"
  | "say.exec.add.command_needed"
  | "say.exec.add.crumbs"
  | "say.exec.add.keys"
  | "say.exec.add.name_needed"
  | "say.exec.add.none"
  | "say.exec.add.pick"
  | "say.exec.add.search"
  | "say.exec.added"
  | "say.exec.advised"
  | "say.exec.automatic"
  | "say.exec.ceiling"
  | "say.exec.checking"
  | "say.exec.copied"
  | "say.exec.default_auto"
  | "say.exec.default_model"
  | "say.exec.defaults"
  | "say.exec.empty"
  | "say.exec.enabled"
  | "say.exec.endpoint"
  | "say.exec.forget_body"
  | "say.exec.forget_title"
  | "say.exec.found"
  | "say.exec.group.absent"
  | "say.exec.group.installed"
  | "say.exec.home"
  | "say.exec.launch"
  | "say.exec.name"
  | "say.exec.next"
  | "say.exec.no_variables"
  | "say.exec.none"
  | "say.exec.none_ready"
  | "say.exec.secret"
  | "say.exec.secret_saved"
  | "say.exec.shown"
  | "say.exec.signin.cancelled"
  | "say.exec.signin.code"
  | "say.exec.signin.done"
  | "say.exec.signin.expired"
  | "say.exec.signin.failed"
  | "say.exec.signin.open"
  | "say.exec.signin.starting"
  | "say.exec.signin.verifying"
  | "say.exec.start_mode"
  | "say.exec.state.disabled"
  | "say.exec.state.failing"
  | "say.exec.state.missing"
  | "say.exec.state.ready"
  | "say.exec.state.signedOut"
  | "say.exec.state.unknown"
  | "say.exec.state.updateNeeded"
  | "say.exec.step.check"
  | "say.exec.step.enable"
  | "say.exec.step.install"
  | "say.exec.step.install_url"
  | "say.exec.step.sign_in"
  | "say.exec.step.sign_in_here"
  | "say.exec.step.sign_in_owner"
  | "say.exec.step.update"
  | "say.exec.step.update_to"
  | "say.exec.still"
  | "say.exec.title"
  | "say.exec.toggle_unavailable"
  | "say.exec.usable"
  | "say.exec.context"
  | "say.exec.default"
  | "say.exec.gone"
  | "say.exec.last_checked"
  | "say.exec.model_count"
  | "say.exec.models"
  | "say.exec.path"
  | "say.exec.program"
  | "say.exec.variable_name"
  | "say.exec.variable_value"
  | "say.exec.variables"
  | "say.frame.attention"
  | "say.frame.navigation"
  | "say.handoff.preparing_summary"
  | "say.handoff.switch_title"
  | "say.home.navigation_hint"
  | "say.home.nothing"
  | "say.home.title"
  | "say.input.attachment_too_large"
  | "say.input.outbox_confirm"
  | "say.keys.browser"
  | "say.keys.chip"
  | "say.keys.customized"
  | "say.keys.description"
  | "say.keys.editing"
  | "say.keys.group.conversations"
  | "say.keys.group.conversations_description"
  | "say.keys.group.general"
  | "say.keys.group.general_description"
  | "say.keys.group.tabs"
  | "say.keys.group.tabs_description"
  | "say.keys.group.view"
  | "say.keys.group.view_description"
  | "say.keys.hint.appearance_mode"
  | "say.keys.hint.attention"
  | "say.keys.hint.focus_next"
  | "say.keys.hint.focus_previous"
  | "say.keys.hint.jump"
  | "say.keys.hint.new_in_project"
  | "say.keys.hint.open_conversation"
  | "say.keys.hint.search"
  | "say.keys.hint.tab_select"
  | "say.keys.jump_item"
  | "say.keys.no_match"
  | "say.keys.none"
  | "say.keys.plain.mac"
  | "say.keys.plain.other"
  | "say.keys.press_to_search"
  | "say.keys.recording"
  | "say.keys.reserved"
  | "say.keys.search"
  | "say.keys.system"
  | "say.keys.tab_item"
  | "say.keys.tab_last"
  | "say.keys.taken"
  | "say.keys.taken_by"
  | "say.keys.unused"
  | "say.keys.web"
  | "say.lang.applies"
  | "say.lang.choice"
  | "say.lang.follows_system.desktop"
  | "say.lang.follows_system.web"
  | "say.lang.name"
  | "say.lang.system"
  | "say.lang.system_drawn"
  | "say.list.card.created"
  | "say.list.card.executor"
  | "say.list.count"
  | "say.list.failed"
  | "say.list.loading"
  | "say.list.no_match"
  | "say.list.phrase_pair"
  | "say.list.pinned"
  | "say.list.remove.body"
  | "say.list.remove.title"
  | "say.list.rename_title"
  | "say.list.search_label"
  | "say.list.untitled"
  | "say.look.description"
  | "say.look.font.geist"
  | "say.look.font.geist_mono"
  | "say.look.font.geist_serif"
  | "say.look.font.serif"
  | "say.look.font.system"
  | "say.look.font.system_mono"
  | "say.look.font.theme_mono"
  | "say.look.font.theme_sans"
  | "say.look.font.theme_serif"
  | "say.look.font_preset.geist"
  | "say.look.font_preset.reading"
  | "say.look.font_preset.system"
  | "say.look.mode.description"
  | "say.look.mode.modes.dark"
  | "say.look.mode.modes.light"
  | "say.look.mode.modes.system"
  | "say.look.mode.title"
  | "say.look.theme.accent"
  | "say.look.theme.accent_auto"
  | "say.look.theme.accent_system.linux"
  | "say.look.theme.accent_system.mac"
  | "say.look.theme.accent_system.other"
  | "say.look.theme.accent_system.windows"
  | "say.look.theme.accent_theme"
  | "say.look.theme.accents.auto"
  | "say.look.theme.accents.system"
  | "say.look.theme.accents.theme"
  | "say.look.theme.copied"
  | "say.look.theme.copy_failed"
  | "say.look.theme.editing"
  | "say.look.theme.editing_copied"
  | "say.look.theme.groups.base"
  | "say.look.theme.groups.saved"
  | "say.look.theme.groups.tweakcn"
  | "say.look.theme.importing.code"
  | "say.look.theme.importing.default_name"
  | "say.look.theme.importing.description"
  | "say.look.theme.importing.full"
  | "say.look.theme.importing.ignored"
  | "say.look.theme.importing.invalid"
  | "say.look.theme.importing.name"
  | "say.look.theme.importing.no_dark"
  | "say.look.theme.importing.preview"
  | "say.look.theme.importing.title"
  | "say.look.theme.importing.unusable"
  | "say.look.theme.name"
  | "say.look.theme.no_match"
  | "say.look.theme.remove_hint"
  | "say.look.theme.remove_hint_current"
  | "say.look.theme.remove_title"
  | "say.look.theme.rename_title"
  | "say.look.theme.search"
  | "say.look.theme.title"
  | "say.look.transparency.advanced"
  | "say.look.transparency.auto_material"
  | "say.look.transparency.auto_wallpaper"
  | "say.look.transparency.background"
  | "say.look.transparency.background_hints.solid"
  | "say.look.transparency.background_hints.translucent"
  | "say.look.transparency.background_hints.wallpaper"
  | "say.look.transparency.backgrounds.solid"
  | "say.look.transparency.backgrounds.translucent"
  | "say.look.transparency.backgrounds.wallpaper"
  | "say.look.transparency.custom"
  | "say.look.transparency.groups.floating"
  | "say.look.transparency.groups.window"
  | "say.look.transparency.inactive"
  | "say.look.transparency.inactive_hint"
  | "say.look.transparency.levels"
  | "say.look.transparency.material"
  | "say.look.transparency.material_hint"
  | "say.look.transparency.material_reduced"
  | "say.look.transparency.materials.acrylic"
  | "say.look.transparency.materials.auto"
  | "say.look.transparency.materials.content"
  | "say.look.transparency.materials.fullscreen_ui"
  | "say.look.transparency.materials.header"
  | "say.look.transparency.materials.hud"
  | "say.look.transparency.materials.menu"
  | "say.look.transparency.materials.mica"
  | "say.look.transparency.materials.popover"
  | "say.look.transparency.materials.selection"
  | "say.look.transparency.materials.sheet"
  | "say.look.transparency.materials.sidebar"
  | "say.look.transparency.materials.solid"
  | "say.look.transparency.materials.tabbed"
  | "say.look.transparency.materials.titlebar"
  | "say.look.transparency.materials.tooltip"
  | "say.look.transparency.materials.under_page"
  | "say.look.transparency.materials.under_window"
  | "say.look.transparency.materials.window"
  | "say.look.transparency.nothing"
  | "say.look.transparency.nothing_material"
  | "say.look.transparency.opaque"
  | "say.look.transparency.sources.auto"
  | "say.look.transparency.sources.custom"
  | "say.look.transparency.surfaces.blur.hint"
  | "say.look.transparency.surfaces.blur.label"
  | "say.look.transparency.surfaces.blur.title"
  | "say.look.transparency.surfaces.content.hint"
  | "say.look.transparency.surfaces.content.label"
  | "say.look.transparency.surfaces.content.title"
  | "say.look.transparency.surfaces.menus.hint"
  | "say.look.transparency.surfaces.menus.label"
  | "say.look.transparency.surfaces.menus.title"
  | "say.look.transparency.surfaces.panels.hint"
  | "say.look.transparency.surfaces.panels.label"
  | "say.look.transparency.surfaces.panels.title"
  | "say.look.transparency.surfaces.sidebar.hint"
  | "say.look.transparency.surfaces.sidebar.label"
  | "say.look.transparency.surfaces.sidebar.title"
  | "say.look.transparency.title"
  | "say.look.typography.advanced"
  | "say.look.typography.code"
  | "say.look.typography.code_font"
  | "say.look.typography.code_font_hint"
  | "say.look.typography.content_font"
  | "say.look.typography.content_font_hint"
  | "say.look.typography.densities.comfortable"
  | "say.look.typography.densities.compact"
  | "say.look.typography.density"
  | "say.look.typography.density_hint"
  | "say.look.typography.ligatures"
  | "say.look.typography.ligatures_hint"
  | "say.look.typography.line_height"
  | "say.look.typography.optical_sizing"
  | "say.look.typography.optical_sizing_hint"
  | "say.look.typography.preset"
  | "say.look.typography.preset_hints.geist"
  | "say.look.typography.preset_hints.reading"
  | "say.look.typography.preset_hints.system"
  | "say.look.typography.role"
  | "say.look.typography.roles.code"
  | "say.look.typography.roles.content_body"
  | "say.look.typography.roles.content_small"
  | "say.look.typography.roles.heading"
  | "say.look.typography.roles.heading_small"
  | "say.look.typography.roles.kbd"
  | "say.look.typography.roles.ui_body"
  | "say.look.typography.roles.ui_caption"
  | "say.look.typography.roles.ui_label"
  | "say.look.typography.roles.ui_micro"
  | "say.look.typography.roles.ui_nano"
  | "say.look.typography.roles.ui_title"
  | "say.look.typography.sample"
  | "say.look.typography.scale"
  | "say.look.typography.scale_hint.mac"
  | "say.look.typography.scale_hint.other"
  | "say.look.typography.size"
  | "say.look.typography.source"
  | "say.look.typography.source_hint"
  | "say.look.typography.sources.custom"
  | "say.look.typography.sources.preset"
  | "say.look.typography.sources.theme"
  | "say.look.typography.theme_fonts"
  | "say.look.typography.title"
  | "say.look.typography.ui_font"
  | "say.look.typography.ui_font_hint"
  | "say.look.typography.weight"
  | "say.look.typography.weights.400"
  | "say.look.typography.weights.500"
  | "say.look.typography.weights.600"
  | "say.look.wallpaper.advanced"
  | "say.look.wallpaper.assignment"
  | "say.look.wallpaper.blur"
  | "say.look.wallpaper.blur_hint"
  | "say.look.wallpaper.clear_hint"
  | "say.look.wallpaper.clear_title"
  | "say.look.wallpaper.drop"
  | "say.look.wallpaper.empty_hint"
  | "say.look.wallpaper.empty_title"
  | "say.look.wallpaper.failed"
  | "say.look.wallpaper.fit"
  | "say.look.wallpaper.fit_hint"
  | "say.look.wallpaper.fits.contain"
  | "say.look.wallpaper.fits.cover"
  | "say.look.wallpaper.fits.stretch"
  | "say.look.wallpaper.fits.tile"
  | "say.look.wallpaper.focal"
  | "say.look.wallpaper.focal_hint"
  | "say.look.wallpaper.for_dark"
  | "say.look.wallpaper.for_light"
  | "say.look.wallpaper.full"
  | "say.look.wallpaper.hidden"
  | "say.look.wallpaper.imported.added"
  | "say.look.wallpaper.imported.none"
  | "say.look.wallpaper.imported.skipped"
  | "say.look.wallpaper.in_dark"
  | "say.look.wallpaper.in_light"
  | "say.look.wallpaper.opacity"
  | "say.look.wallpaper.opacity_hint"
  | "say.look.wallpaper.overlay"
  | "say.look.wallpaper.overlay_hint"
  | "say.look.wallpaper.overlays.dark"
  | "say.look.wallpaper.overlays.light"
  | "say.look.wallpaper.overlays.none"
  | "say.look.wallpaper.overlays.theme"
  | "say.look.wallpaper.point.0"
  | "say.look.wallpaper.point.1"
  | "say.look.wallpaper.point.2"
  | "say.look.wallpaper.point.3"
  | "say.look.wallpaper.point.4"
  | "say.look.wallpaper.point.5"
  | "say.look.wallpaper.point.6"
  | "say.look.wallpaper.point.7"
  | "say.look.wallpaper.point.8"
  | "say.look.wallpaper.remove_hint"
  | "say.look.wallpaper.remove_title"
  | "say.look.wallpaper.same_as_light"
  | "say.look.wallpaper.show"
  | "say.look.wallpaper.show_hint"
  | "say.look.wallpaper.tint"
  | "say.look.wallpaper.tint_hint"
  | "say.look.wallpaper.title"
  | "say.mach.add_title"
  | "say.mach.added"
  | "say.mach.approve_there"
  | "say.mach.approving"
  | "say.mach.browser_note"
  | "say.mach.code_here"
  | "say.mach.code_there"
  | "say.mach.codes_differ"
  | "say.mach.compare"
  | "say.mach.compare_ssh"
  | "say.mach.composer_offline"
  | "say.mach.composer_outdated"
  | "say.mach.connecting"
  | "say.mach.link"
  | "say.mach.link_placeholder"
  | "say.mach.list"
  | "say.mach.machine"
  | "say.mach.missing_title"
  | "say.mach.name"
  | "say.mach.offline_word"
  | "say.mach.pick_title"
  | "say.mach.problem.declined"
  | "say.mach.problem.expired"
  | "say.mach.problem.hostKey"
  | "say.mach.problem.hostKeyChanged"
  | "say.mach.problem.install"
  | "say.mach.problem.known"
  | "say.mach.problem.login"
  | "say.mach.problem.malformed"
  | "say.mach.problem.mismatch"
  | "say.mach.problem.notSecure"
  | "say.mach.problem.other"
  | "say.mach.problem.otherNetwork"
  | "say.mach.problem.outdated"
  | "say.mach.problem.pageNotLinkable"
  | "say.mach.problem.ssh"
  | "say.mach.problem.unavailable"
  | "say.mach.problem.unreachable"
  | "say.mach.reach.address"
  | "say.mach.reach.page"
  | "say.mach.reach.ssh"
  | "say.mach.reach.this"
  | "say.mach.reading_code"
  | "say.mach.remove_body"
  | "say.mach.remove_title"
  | "say.mach.ssh.checking"
  | "say.mach.ssh.forwarding"
  | "say.mach.ssh.installing"
  | "say.mach.ssh.inviting"
  | "say.mach.ssh.starting"
  | "say.mach.ssh_host"
  | "say.mach.ssh_placeholder"
  | "say.mach.status.connecting"
  | "say.mach.status.offline"
  | "say.mach.status.online"
  | "say.mach.status.outdated"
  | "say.mach.status.reconnecting"
  | "say.mach.status.unpaired"
  | "say.mach.this_computer"
  | "say.mach.waiting"
  | "say.mach.way_link"
  | "say.mach.way_ssh"
  | "say.notify.blocked"
  | "say.notify.choice"
  | "say.notify.denied"
  | "say.notify.hint"
  | "say.notify.mode.banner"
  | "say.notify.mode.both"
  | "say.notify.mode.off"
  | "say.notify.mode.sound"
  | "say.notify.test_body"
  | "say.notify.title"
  | "say.notify.unsupported"
  | "say.pair.web.environment"
  | "say.pair.web.key"
  | "say.pair.web.link"
  | "say.pair.web.no_invite"
  | "say.pair.web.step.approve"
  | "say.pair.web.step.identify"
  | "say.pair.web.step.request"
  | "say.pair.web.stopped"
  | "say.pairx.code"
  | "say.pairx.environment"
  | "say.pairx.name"
  | "say.pairx.title"
  | "say.pairx.trouble.declined"
  | "say.pairx.trouble.expired"
  | "say.pairx.trouble.identityChanged"
  | "say.pairx.trouble.keyExpired"
  | "say.pairx.trouble.offline"
  | "say.pairx.trouble.outdated"
  | "say.pairx.trouble.reconnecting"
  | "say.pairx.trouble.revoked"
  | "say.pairx.trouble.unknownDevice"
  | "say.pairx.waiting"
  | "say.policy.full_access_warn"
  | "say.power.keep_awake"
  | "say.power.keep_awake_hint"
  | "say.power.title"
  | "say.project.none"
  | "say.project.remove_body"
  | "say.project.remove_counting"
  | "say.project.remove_title"
  | "say.project.rename_hint"
  | "say.queue.count"
  | "say.queue.paused"
  | "say.quota.balance"
  | "say.quota.failed"
  | "say.quota.left"
  | "say.quota.none"
  | "say.quota.refresh"
  | "say.quota.remaining"
  | "say.quota.resets"
  | "say.quota.scoped"
  | "say.quota.span.days"
  | "say.quota.span.fiveHour"
  | "say.quota.span.hours"
  | "say.quota.span.monthly"
  | "say.quota.span.other"
  | "say.quota.span.weekly"
  | "say.quota.unknown"
  | "say.quota.unlimited"
  | "say.quota.unread"
  | "say.quota.unsupported"
  | "say.quota.updated"
  | "say.recent.title"
  | "say.repo.ahead"
  | "say.repo.barrier.detached"
  | "say.repo.barrier.none"
  | "say.repo.barrier.shared"
  | "say.repo.base_search"
  | "say.repo.branch_busy"
  | "say.repo.branch_elsewhere"
  | "say.repo.branch_search"
  | "say.repo.check.failed"
  | "say.repo.check.other"
  | "say.repo.check.passed"
  | "say.repo.check.pending"
  | "say.repo.check.waiting"
  | "say.repo.checks"
  | "say.repo.checks_partial"
  | "say.repo.comments"
  | "say.repo.detached"
  | "say.repo.files"
  | "say.repo.heading.branch"
  | "say.repo.heading.round"
  | "say.repo.heading.working"
  | "say.repo.link_placeholder"
  | "say.repo.message"
  | "say.repo.no_branches"
  | "say.repo.no_pulls"
  | "say.repo.none"
  | "say.repo.panel"
  | "say.repo.pr_title"
  | "say.repo.publish_failed"
  | "say.repo.pull.closed"
  | "say.repo.pull.draft"
  | "say.repo.pull.merged"
  | "say.repo.pull.open"
  | "say.repo.pull.unknown"
  | "say.repo.selected"
  | "say.repo.signal.behind"
  | "say.repo.signal.dirty"
  | "say.repo.signal.publishing"
  | "say.repo.step.branch"
  | "say.repo.step.commit"
  | "say.repo.step.pull"
  | "say.repo.step.push"
  | "say.repo.step_state.done"
  | "say.repo.step_state.failed"
  | "say.repo.step_state.noChanges"
  | "say.repo.step_state.running"
  | "say.repo.step_state.verifying"
  | "say.repo.step_state.waiting"
  | "say.repo.tab.changes"
  | "say.repo.tab.pulls"
  | "say.repo.truncated"
  | "say.repo.verdict.failed"
  | "say.repo.verdict.other"
  | "say.repo.verdict.passed"
  | "say.repo.verdict.pending"
  | "say.repo.verdict.waiting"
  | "say.repo.watch"
  | "say.sample.add_rate_limiting_to_the_gateway"
  | "say.sample.bump_dependencies"
  | "say.sample.child_approval"
  | "say.sample.child_review"
  | "say.sample.child_tests"
  | "say.sample.convert_these_pngs_to_webp"
  | "say.sample.design_the_conversation_sidebar"
  | "say.sample.draft_the_release_notes"
  | "say.sample.explain_the_retry_budget"
  | "say.sample.failure_overloaded"
  | "say.sample.fix_reconnect_after_sleep"
  | "say.sample.migrate_the_settings_store"
  | "say.sample.onboarding_walkthrough"
  | "say.sample.outline_the_migration_guide"
  | "say.sample.plan_body"
  | "say.sample.plan_change"
  | "say.sample.plan_read"
  | "say.sample.plan_title"
  | "say.sample.plan_verify"
  | "say.sample.port_the_scheduler_tests"
  | "say.sample.refactor_the_row_projection"
  | "say.sample.regex_for_log_timestamps"
  | "say.sample.review_the_auth_middleware"
  | "say.sample.script_approval_command"
  | "say.sample.script_approval_intro"
  | "say.sample.script_checks_bench"
  | "say.sample.script_checks_header"
  | "say.sample.script_checks_lint"
  | "say.sample.script_checks_tests"
  | "say.sample.script_checks_text"
  | "say.sample.script_cold_description"
  | "say.sample.script_cold_label"
  | "say.sample.script_limiter_prompt"
  | "say.sample.script_limiter_reason"
  | "say.sample.script_limiter_result"
  | "say.sample.script_migration_prompt"
  | "say.sample.script_migration_result"
  | "say.sample.script_question_header"
  | "say.sample.script_question_text"
  | "say.sample.script_reconnect_intro"
  | "say.sample.script_reconnect_prompt"
  | "say.sample.script_reconnect_reason"
  | "say.sample.script_reconnect_result"
  | "say.sample.script_retry_prompt"
  | "say.sample.script_retry_result"
  | "say.sample.script_sidebar_prompt"
  | "say.sample.script_sidebar_reason"
  | "say.sample.script_sidebar_result"
  | "say.sample.script_startup_prompt"
  | "say.sample.script_startup_result"
  | "say.sample.script_warm_description"
  | "say.sample.script_warm_label"
  | "say.sample.spike_a_sqlite_replica"
  | "say.sample.split_the_build_into_stages"
  | "say.sample.summarize_the_week_s_notes"
  | "say.sample.bump_the_parser"
  | "say.sample.trace_the_slow_health_check"
  | "say.sample.tune_the_connection_pool"
  | "say.sample.why_is_the_cold_start_slow"
  | "say.set.devices"
  | "say.set.general"
  | "say.set.machines"
  | "say.set.page.about"
  | "say.set.page.appearance"
  | "say.set.page.devices"
  | "say.set.page.executors"
  | "say.set.page.general"
  | "say.set.page.keys"
  | "say.set.page.machines"
  | "say.set.page.usage"
  | "say.set.quit"
  | "say.set.quit.ask"
  | "say.set.quit.keep"
  | "say.set.quit.stop"
  | "say.set.region"
  | "say.set.save_error"
  | "say.set.title"
  | "say.start.base"
  | "say.start.build_in"
  | "say.start.need_executor"
  | "say.start.need_model"
  | "say.start.need_project"
  | "say.start.new_worktree_hint"
  | "say.start.pick_executor"
  | "say.start.setting_up"
  | "say.start.work_on"
  | "say.switch.carried"
  | "say.switch.coverage_unknown"
  | "say.switch.next_turn"
  | "say.switch.partial"
  | "say.switch.resume"
  | "say.switch.window"
  | "say.tabs.label"
  | "say.threads.archived"
  | "say.threads.archived_empty"
  | "say.threads.card.branch"
  | "say.threads.card.project"
  | "say.threads.clear"
  | "say.threads.clear_working"
  | "say.threads.partial"
  | "say.threads.reason.busy"
  | "say.threads.reason.outdated"
  | "say.threads.reason.permission"
  | "say.threads.scope_all"
  | "say.threads.settled"
  | "say.threads.settled_at"
  | "say.threads.snooze_body"
  | "say.threads.snooze_past"
  | "say.threads.snooze_title"
  | "say.threads.snoozed"
  | "say.threads.state.answer"
  | "say.threads.state.approval"
  | "say.threads.state.check"
  | "say.threads.state.failure"
  | "say.threads.state.plan"
  | "say.threads.state.preparation"
  | "say.threads.state.quota"
  | "say.threads.state.ready"
  | "say.threads.state.unknown"
  | "say.threads.state.wait"
  | "say.threads.state.work"
  | "say.threads.todos"
  | "say.threads.undone.archive"
  | "say.threads.undone.settle"
  | "say.threads.undone.snooze"
  | "say.threads.until"
  | "say.threads.working"
  | "say.time.at"
  | "say.time.days"
  | "say.time.hours"
  | "say.time.minutes"
  | "say.time.now"
  | "say.tl.answer_placeholder"
  | "say.tl.arguments"
  | "say.tl.attachment"
  | "say.tl.callout.caution"
  | "say.tl.callout.danger"
  | "say.tl.callout.details"
  | "say.tl.callout.important"
  | "say.tl.callout.info"
  | "say.tl.callout.note"
  | "say.tl.callout.tip"
  | "say.tl.callout.warning"
  | "say.tl.changed_files"
  | "say.tl.child.cancelled"
  | "say.tl.child.completed"
  | "say.tl.child.failed"
  | "say.tl.child.queued"
  | "say.tl.child.waiting"
  | "say.tl.child.working"
  | "say.tl.code"
  | "say.tl.copied"
  | "say.tl.copy"
  | "say.tl.did.agent"
  | "say.tl.did.command"
  | "say.tl.did.edit"
  | "say.tl.did.fetch"
  | "say.tl.did.other"
  | "say.tl.did.plan"
  | "say.tl.did.read"
  | "say.tl.did.search"
  | "say.tl.did.web_search"
  | "say.tl.diff_unavailable"
  | "say.tl.doing.agent"
  | "say.tl.doing.command"
  | "say.tl.doing.edit"
  | "say.tl.doing.fetch"
  | "say.tl.doing.other"
  | "say.tl.doing.plan"
  | "say.tl.doing.read"
  | "say.tl.doing.search"
  | "say.tl.doing.web_search"
  | "say.tl.empty"
  | "say.tl.empty_response"
  | "say.tl.end.failed"
  | "say.tl.end.interrupted"
  | "say.tl.end.limit"
  | "say.tl.end.lost"
  | "say.tl.end.superseded"
  | "say.tl.end.uncertain"
  | "say.tl.end.undelivered"
  | "say.tl.exit_code"
  | "say.tl.failed_count"
  | "say.tl.fresh"
  | "say.tl.image"
  | "say.tl.image_blocked"
  | "say.tl.label"
  | "say.tl.link_blocked"
  | "say.tl.loading"
  | "say.tl.loading_older"
  | "say.tl.mark.cleared"
  | "say.tl.mark.compact_failed"
  | "say.tl.mark.compacted"
  | "say.tl.mark.compacting"
  | "say.tl.mark.forked"
  | "say.tl.mark.switched"
  | "say.tl.milliseconds"
  | "say.tl.minutes_seconds"
  | "say.tl.more_work"
  | "say.tl.no_output"
  | "say.tl.note_back"
  | "say.tl.note_ref"
  | "say.tl.notes"
  | "say.tl.output"
  | "say.tl.plan_progress"
  | "say.tl.queued"
  | "say.tl.request.answered"
  | "say.tl.request.approved"
  | "say.tl.request.command"
  | "say.tl.request.declined"
  | "say.tl.request.expired"
  | "say.tl.request.file"
  | "say.tl.request.other"
  | "say.tl.request.secret"
  | "say.tl.request.secret_saved"
  | "say.tl.revert_body"
  | "say.tl.revert_files_hint"
  | "say.tl.revert_title"
  | "say.tl.revert_turns"
  | "say.tl.rewound_turns"
  | "say.tl.seconds"
  | "say.tl.sending"
  | "say.tl.show_less"
  | "say.tl.show_more"
  | "say.tl.steer"
  | "say.tl.steer_pending"
  | "say.tl.stopped_after"
  | "say.tl.stopped_plain"
  | "say.tl.subagents"
  | "say.tl.sum.agent"
  | "say.tl.sum.command"
  | "say.tl.sum.edit"
  | "say.tl.sum.fetch"
  | "say.tl.sum.other"
  | "say.tl.sum.plan"
  | "say.tl.sum.read"
  | "say.tl.sum.search"
  | "say.tl.sum.thought"
  | "say.tl.sum.web_search"
  | "say.tl.thinking"
  | "say.tl.thought"
  | "say.tl.tokens"
  | "say.tl.tool.asked"
  | "say.tl.tool.background"
  | "say.tl.tool.created"
  | "say.tl.tool.empty_file"
  | "say.tl.tool.errors"
  | "say.tl.tool.files"
  | "say.tl.tool.lines"
  | "say.tl.tool.lines_from"
  | "say.tl.tool.matches"
  | "say.tl.tool.more_lines"
  | "say.tl.tool.more_matches"
  | "say.tl.tool.no_matches"
  | "say.tl.tool.report"
  | "say.tl.tool.sources"
  | "say.tl.tool.status"
  | "say.tl.tool.steps"
  | "say.tl.tool.task"
  | "say.tl.truncated"
  | "say.tl.unresponsive"
  | "say.tl.waiting.agents"
  | "say.tl.waiting.approval"
  | "say.tl.waiting.question"
  | "say.tl.waiting.secret"
  | "say.tl.worked"
  | "say.tl.worked_plain"
  | "say.tl.working"
  | "say.tl.working_for"
  | "say.tl.wrap"
  | "say.turn.stopping"
  | "say.usage.api_estimate"
  | "say.usage.breakdown"
  | "say.usage.by.day"
  | "say.usage.by.hour"
  | "say.usage.by.label"
  | "say.usage.by.model"
  | "say.usage.chart.cost_day"
  | "say.usage.chart.cost_hour"
  | "say.usage.chart.tokens_day"
  | "say.usage.chart.tokens_hour"
  | "say.usage.col.share"
  | "say.usage.col.time"
  | "say.usage.failed"
  | "say.usage.kind.cacheRead"
  | "say.usage.kind.cacheWrite"
  | "say.usage.kind.input"
  | "say.usage.kind.other"
  | "say.usage.kind.output"
  | "say.usage.metric.cost"
  | "say.usage.metric.label"
  | "say.usage.metric.limits"
  | "say.usage.metric.tokens"
  | "say.usage.mix.cost"
  | "say.usage.mix.tokens"
  | "say.usage.more"
  | "say.usage.no_price"
  | "say.usage.none"
  | "say.usage.period.day"
  | "say.usage.period.label"
  | "say.usage.period.month"
  | "say.usage.period.quarter"
  | "say.usage.period.week"
  | "say.usage.sum.saved"
  | "say.usage.threads"
  | "say.usage.token_count"
  | "say.usage.total"
  | "say.usage.unpriced_share"
  | "why.addp.drop_browser"
  | "why.addp.invalid"
  | "why.addp.limited"
  | "why.addp.missing"
  | "why.addp.missing_location"
  | "why.addp.name.characters"
  | "why.addp.name.edges"
  | "why.addp.name.empty"
  | "why.addp.name.long"
  | "why.addp.name.reserved"
  | "why.addp.no_parent"
  | "why.addp.notDirectory"
  | "why.addp.outdated"
  | "why.addp.outside"
  | "why.addp.private"
  | "why.addp.repo_unparsed"
  | "why.addp.taken"
  | "why.addp.unpaired"
  | "why.addp.unreadable"
  | "why.creation.addingDisabled"
  | "why.creation.authenticationFailed"
  | "why.creation.authenticationRequired"
  | "why.creation.destinationOccupied"
  | "why.creation.existingFile"
  | "why.creation.gitFailed"
  | "why.creation.hostUnreachable"
  | "why.creation.interrupted"
  | "why.creation.invalidName"
  | "why.creation.operationLimit"
  | "why.creation.other"
  | "why.creation.outsideBoundary"
  | "why.creation.parentUnavailable"
  | "why.creation.repositoryNotFound"
  | "why.creation.sourceUnavailable"
  | "why.creation.unsupportedSource"
  | "why.creation.wait"
  | "why.creation.writeFailed"
  | "why.exec.disabled"
  | "why.exec.not_logged_in"
  | "why.exec.unknown"
  | "why.model.endpoint_unreachable";

export interface MessageArgs {
  readonly "act.addp.add": "name";
  readonly "act.addp.clone_here": "name";
  readonly "act.addp.open": "name";
  readonly "act.addp.use_folder": "name";
  readonly "act.agents.all": "n";
  readonly "act.cmd.conversation.jump": "n";
  readonly "act.cmd.tab.select": "n";
  readonly "act.composer.detach": "name";
  readonly "act.desk.open": "name";
  readonly "act.dev.more": "name";
  readonly "act.exec.remove_variable": "name";
  readonly "act.keys.add_for": "name";
  readonly "act.keys.restore_to": "keys";
  readonly "act.look.wallpaper.use": "name";
  readonly "act.mach.more": "name";
  readonly "act.menu.about": "name";
  readonly "act.menu.hide": "name";
  readonly "act.menu.look_up": "words";
  readonly "act.menu.quit.mac": "name";
  readonly "act.project.more": "name";
  readonly "act.repo.create_branch": "name";
  readonly "act.repo.pull_behind": "n";
  readonly "act.repo.select_file": "name";
  readonly "act.repo.view_log": "name";
  readonly "act.set.restore_row": "name";
  readonly "act.threads.many": "action" | "n";
  readonly "act.tl.tool.open_link": "host";
  readonly "err.proto.invalid_params": "path";
  readonly "err.proto.version_unsupported": "update_text";
  readonly "local.generic": "name";
  readonly "say.addp.adding": "name";
  readonly "say.addp.branch": "name";
  readonly "say.addp.creates": "base" | "folders";
  readonly "say.addp.in_folder": "path";
  readonly "say.addp.relation.contains": "names";
  readonly "say.addp.relation.inside": "names";
  readonly "say.addp.target": "path";
  readonly "say.agents.active": "n";
  readonly "say.agents.asks": "n";
  readonly "say.agents.brought": "title";
  readonly "say.agents.ceiling": "mode";
  readonly "say.agents.ended": "n";
  readonly "say.agents.from": "title";
  readonly "say.agents.more_ended": "n";
  readonly "say.agents.more_queued": "n";
  readonly "say.agents.more_replies": "n";
  readonly "say.agents.reply_from": "title";
  readonly "say.agents.via": "title";
  readonly "say.ask.page": "n" | "total";
  readonly "say.ask.resets": "time";
  readonly "say.clock.example": "time";
  readonly "say.conn.reconnecting": "seconds";
  readonly "say.creation.cancelled": "name";
  readonly "say.creation.failed": "name";
  readonly "say.creation.percent": "n";
  readonly "say.ctxw.about": "n";
  readonly "say.ctxw.auto": "at";
  readonly "say.ctxw.tip": "used" | "window";
  readonly "say.ctxw.tip_about": "used" | "window";
  readonly "say.ctxw.word": "n";
  readonly "say.desk.ask": "n";
  readonly "say.desk.ask_detail": "name";
  readonly "say.desk.running": "n";
  readonly "say.desk.waiting": "n";
  readonly "say.dev.expires_minutes": "n";
  readonly "say.dev.expires_seconds": "n";
  readonly "say.dev.idle_after": "n";
  readonly "say.dev.label": "app" | "system";
  readonly "say.dev.paired_as": "name";
  readonly "say.dev.reach.at": "origin";
  readonly "say.dev.renews_on": "date";
  readonly "say.dev.revoke_title": "name";
  readonly "say.dev.seen": "when";
  readonly "say.dev.wants": "name";
  readonly "say.exec.advised": "version";
  readonly "say.exec.forget_title": "name";
  readonly "say.exec.context": "n";
  readonly "say.exec.model_count": "n";
  readonly "say.exec.shown": "name";
  readonly "say.exec.step.update_to": "version";
  readonly "say.exec.still": "state";
  readonly "say.exec.title": "name" | "state";
  readonly "say.handoff.switch_title": "name";
  readonly "say.keys.browser": "keys";
  readonly "say.keys.chip": "keys" | "name";
  readonly "say.keys.jump_item": "n";
  readonly "say.keys.reserved": "keys" | "what";
  readonly "say.keys.system": "keys";
  readonly "say.keys.tab_item": "n";
  readonly "say.keys.taken": "keys" | "name";
  readonly "say.keys.taken_by": "name";
  readonly "say.keys.unused": "keys";
  readonly "say.lang.system": "name";
  readonly "say.list.count": "n";
  readonly "say.list.failed": "reason";
  readonly "say.list.phrase_pair": "first" | "next";
  readonly "say.look.theme.importing.full": "limit";
  readonly "say.look.theme.importing.ignored": "names";
  readonly "say.look.theme.importing.unusable": "names";
  readonly "say.look.theme.remove_hint": "name";
  readonly "say.look.theme.remove_hint_current": "name";
  readonly "say.look.typography.theme_fonts": "mono" | "sans";
  readonly "say.look.wallpaper.clear_hint": "amount";
  readonly "say.look.wallpaper.full": "limit";
  readonly "say.look.wallpaper.imported.added": "added";
  readonly "say.look.wallpaper.imported.skipped": "done" | "skipped";
  readonly "say.look.wallpaper.remove_hint": "name";
  readonly "say.mach.added": "name";
  readonly "say.mach.approve_there": "code";
  readonly "say.mach.code_there": "host";
  readonly "say.mach.composer_offline": "name";
  readonly "say.mach.composer_outdated": "name";
  readonly "say.mach.reach.address": "host";
  readonly "say.mach.reach.ssh": "host";
  readonly "say.mach.remove_title": "name";
  readonly "say.pairx.environment": "id";
  readonly "say.project.remove_body": "n";
  readonly "say.project.remove_title": "name";
  readonly "say.queue.count": "n";
  readonly "say.quota.left": "percent" | "span";
  readonly "say.quota.resets": "when";
  readonly "say.quota.scoped": "scope" | "span";
  readonly "say.quota.span.days": "n";
  readonly "say.quota.span.hours": "n";
  readonly "say.quota.unknown": "span";
  readonly "say.quota.unsupported": "names";
  readonly "say.quota.updated": "when";
  readonly "say.repo.ahead": "n";
  readonly "say.repo.comments": "n";
  readonly "say.repo.detached": "tip";
  readonly "say.repo.files": "n";
  readonly "say.repo.selected": "n" | "total";
  readonly "say.repo.signal.behind": "n";
  readonly "say.repo.signal.dirty": "n";
  readonly "say.sample.script_limiter_result": "limiter";
  readonly "say.sample.script_migration_result": "settings";
  readonly "say.sample.script_reconnect_result": "reconnect";
  readonly "say.sample.script_sidebar_result":
    | "signalOrder"
    | "signalRule"
    | "signalTest"
    | "testCommand"
    | "titleExample";
  readonly "say.start.base": "name";
  readonly "say.start.build_in": "project";
  readonly "say.start.setting_up": "project";
  readonly "say.switch.carried": "n";
  readonly "say.switch.partial": "n";
  readonly "say.switch.window": "used" | "window";
  readonly "say.threads.clear_working": "n";
  readonly "say.threads.settled_at": "time";
  readonly "say.threads.todos": "n";
  readonly "say.threads.until": "time";
  readonly "say.time.at": "at";
  readonly "say.time.days": "n";
  readonly "say.time.hours": "n";
  readonly "say.time.minutes": "n";
  readonly "say.tl.attachment": "name" | "size";
  readonly "say.tl.changed_files": "n";
  readonly "say.tl.exit_code": "code";
  readonly "say.tl.failed_count": "n";
  readonly "say.tl.image_blocked": "url";
  readonly "say.tl.link_blocked": "url";
  readonly "say.tl.mark.switched": "name";
  readonly "say.tl.milliseconds": "n";
  readonly "say.tl.minutes_seconds": "m" | "s";
  readonly "say.tl.more_work": "n";
  readonly "say.tl.note_back": "n";
  readonly "say.tl.note_ref": "n";
  readonly "say.tl.plan_progress": "done" | "total";
  readonly "say.tl.revert_turns": "n";
  readonly "say.tl.rewound_turns": "n";
  readonly "say.tl.seconds": "n";
  readonly "say.tl.stopped_after": "time";
  readonly "say.tl.subagents": "n";
  readonly "say.tl.sum.agent": "n";
  readonly "say.tl.sum.command": "n";
  readonly "say.tl.sum.edit": "n";
  readonly "say.tl.sum.fetch": "n";
  readonly "say.tl.sum.other": "n";
  readonly "say.tl.sum.read": "n";
  readonly "say.tl.sum.search": "n";
  readonly "say.tl.sum.web_search": "n";
  readonly "say.tl.tokens": "n";
  readonly "say.tl.tool.files": "n";
  readonly "say.tl.tool.lines": "first" | "last";
  readonly "say.tl.tool.lines_from": "first";
  readonly "say.tl.tool.matches": "n";
  readonly "say.tl.tool.more_lines": "n";
  readonly "say.tl.tool.more_matches": "n";
  readonly "say.tl.tool.sources": "n";
  readonly "say.tl.tool.status": "code";
  readonly "say.tl.waiting.agents": "n";
  readonly "say.tl.worked": "time";
  readonly "say.tl.working_for": "time";
  readonly "say.usage.more": "n";
  readonly "say.usage.threads": "n";
  readonly "say.usage.token_count": "n";
  readonly "say.usage.unpriced_share": "share";
}

export const table: Readonly<Record<"en" | "zh", Readonly<Record<MessageKey, string>>>> = {
  en: {
    "act.addp.add": "Add {name}",
    "act.addp.choose_folder": "Choose folder…",
    "act.addp.clone_here": "Clone into {name}",
    "act.addp.close": "Close",
    "act.addp.create": "Create",
    "act.addp.create_add": "Create and add",
    "act.addp.create_clone": "Create and clone",
    "act.addp.next": "Next",
    "act.addp.open": "Open {name}",
    "act.addp.up": "Up one folder",
    "act.addp.use_folder": "Use {name}",
    "act.agents.all": "{n} more sub-agents",
    "act.agents.answer": "Answer",
    "act.agents.back": "All sub-agents",
    "act.agents.bring_back": "Bring back to the parent",
    "act.agents.fewer": "Show fewer",
    "act.agents.parent": "Back to the parent conversation",
    "act.agents.search": "Search sub-agents",
    "act.agents.stop": "Stop",
    "act.agents.stop_all": "Stop all",
    "act.ask.approve_plan": "Approve plan",
    "act.ask.collapse": "Collapse",
    "act.ask.done": "Done",
    "act.ask.expand": "Expand",
    "act.ask.next": "Next",
    "act.ask.next_question": "Next question",
    "act.ask.previous": "Previous",
    "act.ask.remind": "Remind me then",
    "act.ask.revise_plan": "Keep planning",
    "act.ask.send_again": "Send again",
    "act.cmd.appearance.mode": "Switch Between Light and Dark",
    "act.cmd.conversation.archive": "Archive or Unarchive Conversation",
    "act.cmd.conversation.attention": "Next Conversation Waiting for You",
    "act.cmd.conversation.jump": "Go to Conversation {n}",
    "act.cmd.conversation.jump_all": "Go to Conversation 1–9",
    "act.cmd.conversation.new": "New Conversation",
    "act.cmd.conversation.new_in_project": "New Conversation in This Project",
    "act.cmd.conversation.next": "Next Conversation",
    "act.cmd.conversation.pin": "Pin or Unpin Conversation",
    "act.cmd.conversation.previous": "Previous Conversation",
    "act.cmd.conversation.settle": "Mark Conversation as Done or Reopen It",
    "act.cmd.focus.next": "Next Region",
    "act.cmd.focus.previous": "Previous Region",
    "act.cmd.keys.open": "Keyboard Shortcuts",
    "act.cmd.list.archived": "Show or Hide Archived Conversations",
    "act.cmd.list.search": "Find Conversation",
    "act.cmd.navigation.back": "Back",
    "act.cmd.navigation.forward": "Forward",
    "act.cmd.project.add": "Add Project…",
    "act.cmd.settings.open": "Settings…",
    "act.cmd.sidebar.toggle": "Toggle Sidebar",
    "act.cmd.tab.close": "Close Tab",
    "act.cmd.tab.last": "Go to Last Tab",
    "act.cmd.tab.new": "New Tab",
    "act.cmd.tab.next": "Next Tab",
    "act.cmd.tab.previous": "Previous Tab",
    "act.cmd.tab.reopen": "Reopen Closed Tab",
    "act.cmd.tab.select": "Go to Tab {n}",
    "act.cmd.tab.select_all": "Go to Tab 1–9",
    "act.common.cancel": "Cancel",
    "act.common.copy_id": "Copy ID",
    "act.common.retry": "Try again",
    "act.common.undo": "Undo",
    "act.composer.attach": "Add images or files",
    "act.composer.clear": "Clear context",
    "act.composer.detach": "Remove {name}",
    "act.composer.model": "Switch model",
    "act.composer.send": "Send",
    "act.conn.copy_details": "Copy details",
    "act.creation.dismiss": "Dismiss",
    "act.ctx.compact": "Compact context",
    "act.ctxw.compact": "Compact",
    "act.desk.keep": "Keep Running in Background",
    "act.desk.open": "Open {name}",
    "act.desk.restart": "Restart Kraka desktop",
    "act.desk.stop": "Stop Them and Quit",
    "act.dev.allow": "Allow",
    "act.dev.connect": "Connect a device",
    "act.dev.decline": "Decline",
    "act.dev.forget": "Forget this device",
    "act.dev.more": "More for {name}",
    "act.dev.new_invite": "New invitation",
    "act.dev.reach.certificates": "Turn on HTTPS certificates",
    "act.dev.reach.install": "Install Tailscale",
    "act.dev.reach.sign_in": "Sign in to Tailscale",
    "act.dev.rename": "Rename",
    "act.dev.revoke": "Revoke",
    "act.dev.stop_invite": "Stop inviting",
    "act.exec.add": "Add executor",
    "act.exec.add_confirm": "Add",
    "act.exec.add_variable": "Add variable",
    "act.exec.back": "Back",
    "act.exec.check_again": "Check again",
    "act.exec.close": "Close",
    "act.exec.copy": "Copy",
    "act.exec.forget": "Forget",
    "act.exec.get": "Download",
    "act.exec.hide_account": "Hide account",
    "act.exec.open": "Open",
    "act.exec.remove_variable": "Remove {name}",
    "act.exec.show_account": "Show account",
    "act.exec.sign_in": "Sign in",
    "act.exec.sign_in_browser": "Sign in with a browser",
    "act.exec.sign_in_code": "Sign in with a code",
    "act.exec.switch_account": "Switch account",
    "act.exec.turn_off": "Turn off",
    "act.exec.turn_on": "Turn on",
    "act.fork": "Fork from here",
    "act.frame.app_menu": "Application menu",
    "act.frame.resize_sidebar": "Resize sidebar",
    "act.frame.toggle_sidebar": "Toggle sidebar",
    "act.handoff.switch_now": "Switch",
    "act.input.queue": "Queue for next turn",
    "act.keys.add": "Add",
    "act.keys.add_for": "Add a shortcut for “{name}”",
    "act.keys.by_keys": "Search by keys",
    "act.keys.remove": "Remove",
    "act.keys.replace": "Replace",
    "act.keys.reset": "Reset",
    "act.keys.restore_none": "Restore default: no shortcut",
    "act.keys.restore_to": "Restore default: {keys}",
    "act.keys.undo": "Undo reset",
    "act.list.archive": "Archive",
    "act.list.clear_search": "Clear search",
    "act.list.dismiss": "Dismiss",
    "act.list.new": "New conversation",
    "act.list.pin": "Pin",
    "act.list.project.add": "Add project…",
    "act.list.remove": "Delete…",
    "act.list.remove_confirm": "Delete",
    "act.list.rename": "Rename",
    "act.list.unarchive": "Unarchive",
    "act.list.unpin": "Unpin",
    "act.look.reset": "Reset",
    "act.look.theme.confirm_remove": "Delete",
    "act.look.theme.copy": "Copy CSS",
    "act.look.theme.edit": "Edit in tweakcn",
    "act.look.theme.import_theme": "Import theme…",
    "act.look.theme.importing.open": "Open tweakcn",
    "act.look.theme.importing.save": "Import and use",
    "act.look.theme.more": "More theme actions",
    "act.look.theme.next": "Next theme",
    "act.look.theme.previous": "Previous theme",
    "act.look.theme.remove": "Delete…",
    "act.look.theme.rename": "Rename…",
    "act.look.theme.save": "Save",
    "act.look.typography.reset_role": "Reset role",
    "act.look.undo": "Undo reset",
    "act.look.wallpaper.add": "Add wallpaper",
    "act.look.wallpaper.clear": "Clear library",
    "act.look.wallpaper.remove": "Remove",
    "act.look.wallpaper.use": "Use {name}",
    "act.mach.add": "Add machine",
    "act.mach.approve": "Approve",
    "act.mach.continue": "Continue",
    "act.mach.done": "Done",
    "act.mach.more": "More for {name}",
    "act.mach.remove": "Remove",
    "act.mach.rename": "Rename",
    "act.mach.update": "Update",
    "act.menu.about": "About {name}",
    "act.menu.actual_size": "Actual Size",
    "act.menu.add_to_dictionary": "Add to Dictionary",
    "act.menu.close.mac": "Close Window",
    "act.menu.close.other": "Close Window",
    "act.menu.copy.mac": "Copy",
    "act.menu.copy.other": "Copy",
    "act.menu.cut": "Cut",
    "act.menu.delete": "Delete",
    "act.menu.dev_tools": "Toggle Developer Tools",
    "act.menu.edit": "Edit",
    "act.menu.file": "File",
    "act.menu.front": "Bring All to Front",
    "act.menu.full_screen.mac": "Enter Full Screen",
    "act.menu.full_screen.other": "Toggle Full Screen",
    "act.menu.hide": "Hide {name}",
    "act.menu.hide_others": "Hide Others",
    "act.menu.look_up": "Look Up “{words}”",
    "act.menu.minimize": "Minimize",
    "act.menu.paste": "Paste",
    "act.menu.paste_and_match_style": "Paste and Match Style",
    "act.menu.quit.mac": "Quit {name}",
    "act.menu.quit.other": "Quit",
    "act.menu.quit.windows": "Exit",
    "act.menu.redo": "Redo",
    "act.menu.reload.mac": "Reload",
    "act.menu.reload.other": "Reload",
    "act.menu.select_all": "Select All",
    "act.menu.services": "Services",
    "act.menu.show_all": "Show All",
    "act.menu.speech": "Speech",
    "act.menu.start_speaking": "Start Speaking",
    "act.menu.stop_speaking": "Stop Speaking",
    "act.menu.undo": "Undo",
    "act.menu.view.mac": "View",
    "act.menu.view.other": "View",
    "act.menu.window": "Window",
    "act.menu.zoom": "Zoom",
    "act.menu.zoom_in": "Zoom In",
    "act.menu.zoom_out": "Zoom Out",
    "act.notify.open_settings": "Open Notification Settings",
    "act.notify.test": "Try It",
    "act.pair.request": "Request access",
    "act.pair.resume": "Resume",
    "act.pair.trust": "Trust this host",
    "act.pair.use_link": "Use link",
    "act.pairx.hide_full": "Hide",
    "act.pairx.reload": "Reload",
    "act.pairx.show_full": "Show in full",
    "act.pairx.start_over": "Start over",
    "act.project.copy_path": "Copy path",
    "act.project.more": "More for {name}",
    "act.project.remove_confirm": "Remove",
    "act.project.remove_more": "Remove project…",
    "act.project.rename_more": "Rename…",
    "act.queue.collapse": "Hide queued messages",
    "act.queue.expand": "Show queued messages",
    "act.queue.resume": "Resume",
    "act.queue.save": "Save",
    "act.recent.more": "More…",
    "act.repo.branch": "Switch branch",
    "act.repo.close_panel": "Close panel",
    "act.repo.create_branch": "Create branch “{name}”",
    "act.repo.dismiss": "Done",
    "act.repo.link": "Link",
    "act.repo.open_pull": "Open in browser",
    "act.repo.pull_behind": "Pull {n, plural, one {# commit} other {# commits}}",
    "act.repo.pull_request": "Open PR",
    "act.repo.push": "Push",
    "act.repo.resize_panel": "Resize the panel",
    "act.repo.scope": "Choose what to compare",
    "act.repo.see_branch": "See everything on this branch",
    "act.repo.select_file": "Include {name}",
    "act.repo.short.commit": "Commit",
    "act.repo.short.commit_push": "Commit & push",
    "act.repo.short.commit_push_pull": "Commit & open PR",
    "act.repo.short.pull_request": "Open PR",
    "act.repo.short.push": "Push",
    "act.repo.short.push_pull": "Push & open PR",
    "act.repo.unlink": "Unlink",
    "act.repo.view_log": "Show the log of {name}",
    "act.set.back": "Back",
    "act.set.restore": "Restore default",
    "act.set.restore_row": "Restore “{name}” to its default",
    "act.start.add_project": "Add a project",
    "act.start.base": "Choose the base branch",
    "act.start.pick_project": "Pick a project",
    "act.start.place": "Choose where to work",
    "act.start.project": "Choose a project",
    "act.start.without_project": "or start without a project",
    "act.tabs.close_after": "Close Tabs to the Right",
    "act.tabs.close_others": "Close Other Tabs",
    "act.tabs.open": "Open in New Tab",
    "act.threads.copy_link": "Copy Link",
    "act.threads.earlier": "Earlier",
    "act.threads.many": "{action} ({n})",
    "act.threads.move_down": "Move Down",
    "act.threads.move_up": "Move Up",
    "act.threads.scope": "Filter by project",
    "act.threads.settle": "Mark as Done",
    "act.threads.show_archived": "Archived Conversations",
    "act.threads.snooze": "Snooze",
    "act.threads.snooze_custom": "Custom…",
    "act.threads.snooze_hour": "For 1 Hour",
    "act.threads.snooze_hours": "For 3 Hours",
    "act.threads.snooze_tomorrow": "Until Tomorrow, 9:00",
    "act.threads.snooze_week": "Until Next Monday, 9:00",
    "act.threads.unsettle": "Reopen",
    "act.threads.wake": "Wake Now",
    "act.tl.approve": "Approve",
    "act.tl.approve_persistent": "Always allow",
    "act.tl.approve_project": "Always allow in this project",
    "act.tl.approve_session": "Always allow this session",
    "act.tl.copy_message": "Copy message",
    "act.tl.decline": "Decline",
    "act.tl.edit_from_here": "Edit from here",
    "act.tl.edit_queued": "Edit",
    "act.tl.force_stop": "Force stop",
    "act.tl.latest": "Jump to latest",
    "act.tl.more_choices": "More choices",
    "act.tl.open_thread": "Open conversation",
    "act.tl.remove_queued": "Remove",
    "act.tl.revert_files": "Revert files too",
    "act.tl.save_secret": "Save securely",
    "act.tl.send_now": "Send now",
    "act.tl.submit": "Submit",
    "act.tl.tool.copy_command": "Copy command",
    "act.tl.tool.copy_output": "Copy output",
    "act.tl.tool.open_link": "Open {host}",
    "act.tl.view_changes": "View changes",
    "act.turn.interrupt": "Interrupt this turn",
    "enum.ConvPlace.new_worktree": "New worktree",
    "enum.ConvPlace.primary": "Main checkout",
    "enum.ForgeProblem.forbidden": "This account is not allowed to do that",
    "enum.ForgeProblem.hostNotConfigured": "This host is not set up on the environment",
    "enum.ForgeProblem.loginExpired": "The gh sign-in on the environment has expired",
    "enum.ForgeProblem.noRemote": "This repository has no remote",
    "enum.ForgeProblem.notLoggedIn": "gh is not signed in on the environment",
    "enum.ForgeProblem.notVisible": "Not found, or not visible to this account",
    "enum.ForgeProblem.rateLimited": "The host is rate limiting requests; try again later",
    "enum.ForgeProblem.rootUnavailable": "The project directory is unavailable",
    "enum.ForgeProblem.toolMissing": "The gh command is not installed on the environment",
    "enum.ForgeProblem.unexpectedResponse": "The host answered in an unexpected way",
    "enum.ForgeProblem.unreachable": "The host cannot be reached",
    "enum.ForgeProblem.unsupportedRemote": "This remote is not a supported host",
    "enum.PermissionMode.ask": "Ask every time",
    "enum.PermissionMode.edits": "Edit files without asking",
    "enum.PermissionMode.open": "Full access",
    "enum.SwitchRefusal.inputTooLarge": "The conversation is too large for it",
    "enum.SwitchRefusal.invalidState": "Can't switch right now",
    "enum.SwitchRefusal.sourceUnavailable": "The current session can't be read",
    "enum.SwitchRefusal.targetUnavailable": "That executor is unavailable",
    "enum.SwitchRefusal.unsupported": "It doesn't support this switch",
    "err.auth.daemon_proof_invalid":
      "The service could not prove it is the Kraka service; disconnected.",
    "err.auth.device_expired": "This device (or share link) has expired.",
    "err.auth.device_revoked": "This device was revoked. Pair it again to keep using it.",
    "err.auth.peer_rejected": "The connection was refused.",
    "err.auth.proof_invalid":
      "Kraka did not accept this device's proof. For a device of this computer that is a defect: please report it rather than registering again. A device paired from elsewhere has to be paired again.",
    "err.auth.restricted_constraint": "A device with restricted permission cannot do this.",
    "err.binding.executor_disabled": "This executor is turned off.",
    "err.binding.executor_unavailable": "This executor cannot be started right now.",
    "err.binding.executor_unavailable/disabled": "This executor is disabled in settings.",
    "err.binding.executor_unavailable/not_logged_in": "This executor is not signed in.",
    "err.conv.not_found": "This conversation does not exist or was deleted.",
    "err.conv.rewind_target_invalid": "Cannot rewind to this turn.",
    "err.conv.turn_active":
      "This conversation (or one of its sub-agents) still has a turn running or queued. Stop it or wait for it to finish.",
    "err.daemon.busy": "The Kraka service is busy (or the data directory is in use).",
    "err.daemon.not_running": "The Kraka service is not running.",
    "err.daemon.unresponsive": "The Kraka service is not responding.",
    "err.exec.duplicate_variable": "Two variables have the same name",
    "err.exec.missing_secret": "Enter a value for the secret variable",
    "err.exec.no_endpoint": "This executor doesn't use a server address",
    "err.exec.program_not_found": "No program at that path",
    "err.exec.reserved_variable": "Kraka sets this variable itself",
    "err.exec.round_running": "It's running a conversation. Change this once it ends.",
    "err.exec.unknown_agent": "No such agent",
    "err.exec.unknown_model": "This executor doesn't offer that model",
    "err.forge.busy": "A publication is still running",
    "err.forge.forbidden": "This account is not allowed to do that",
    "err.forge.foreignLocator": "That pull request belongs to another repository",
    "err.forge.hostNotConfigured": "This host is not set up on the environment",
    "err.forge.invalidLocator": "That is not a pull request link or number",
    "err.forge.loginExpired": "The gh sign-in on the environment has expired",
    "err.forge.noRemote": "This repository has no remote",
    "err.forge.notLoggedIn": "gh is not signed in on the environment",
    "err.forge.notVisible": "Not found, or not visible to this account",
    "err.forge.rateLimited": "The host is rate limiting requests; try again later",
    "err.forge.rootUnavailable": "The project directory is unavailable",
    "err.forge.shared": "Publishing from here needs the conversation's own worktree",
    "err.forge.toolMissing": "The gh command is not installed on the environment",
    "err.forge.unexpectedResponse": "The host answered in an unexpected way",
    "err.forge.unreachable": "The host cannot be reached",
    "err.forge.unsupportedRemote": "This remote is not a supported host",
    "err.fs.denied":
      "The operating system refused: the sandbox or file permissions do not allow it.",
    "err.fs.not_a_dir": "The target is not a directory.",
    "err.fs.not_a_file": "The target is not a regular file.",
    "err.fs.not_found": "The file or its directory does not exist.",
    "err.fs.stale": "This file was changed elsewhere. Reload it before editing.",
    "err.generic.expired": "This has expired.",
    "err.generic.final": "Something went wrong, and this did not complete.",
    "err.generic.retryable": "Something went wrong. Retrying.",
    "err.git.branchExists": "A branch with that name already exists",
    "err.git.branchUnavailable": "That branch is unavailable or checked out elsewhere",
    "err.git.detached_head": "Not currently on any branch.",
    "err.git.invalidRef": "That is not a valid branch name",
    "err.git.localChanges": "There are uncommitted changes; commit or revert them first",
    "err.git.notFastForward": "The branch has diverged and cannot be fast-forwarded",
    "err.git.observationFailed": "The repository state could not be read",
    "err.git.repositoryUnavailable": "This directory is not a usable git repository",
    "err.git.upstreamUnavailable": "This branch has no upstream to pull from",
    "err.handoff.preview_stale": "The conversation changed after the preview. Preview again.",
    "err.log.intervened": "Things just changed. Check the current state and try again.",
    "err.mode.delegation": "An agent's conversation keeps the mode it was given.",
    "err.mode.executor":
      "This executor allows no more than that. Raise its limit in Settings first.",
    "err.mode.grant": "This device can't choose that mode.",
    "err.mode.session": "This executor doesn't offer that mode.",
    "err.pair.expired": "This pairing expired. Start a new one.",
    "err.project.not_active": "This project does not exist or was removed.",
    "err.project.round_running": "A conversation in this project is still working. Stop it first.",
    "err.project.scratch_fixed": "The temporary project cannot be renamed or removed.",
    "err.project.thread_count_changed":
      "The number of conversations changed. Check the count and try again.",
    "err.project.version_conflict": "The project changed elsewhere. Try again.",
    "err.proto.cmd_conflict":
      "This command's ID was already used by another (a client bug). Please try again.",
    "err.proto.cmd_outcome_unknown":
      "Kraka restarted during this operation, so how far it got is unknown. Kraka did not redo it. Check the current state before deciding.",
    "err.proto.invalid_params": "The request has an invalid parameter ({path}).",
    "err.proto.unavailable": "The Kraka service cannot do this right now.",
    "err.proto.version_unsupported":
      "This client and the Kraka service are incompatible. Please update {update_text}.",
    "err.queue.changed": "The queue changed; try again",
    "err.queue.mismatch": "The queue just changed and was redrawn in its current order.",
    "err.queue.not_held": "The queue is not on hold; nothing to release.",
    "err.setting.not_settable": "This setting must be changed in its dedicated place.",
    "err.setting.unknown_key":
      "No such setting (startup settings can only be changed in daemon.toml).",
    "err.subagent.child_not_found":
      "No sub-agent has this name (never created, or detached by a rewind).",
    "err.sync.not_subscribed": "Sync state is out of step. Resyncing.",
    "err.tool.not_text": "This file is not text.",
    "err.turn.input_invalid":
      "This input is not acceptable (empty, or containing content this executor does not take).",
    "err.turn.not_active":
      "This turn has not started or has already ended; there is nothing to stop.",
    "err.turn.not_found": "This turn does not exist in this conversation.",
    "err.turn.not_queued":
      "This turn has already started and cannot be withdrawn; you can stop it.",
    "err.usage.query_too_large":
      "This usage query has too many groups. Narrow the time range or use fewer groupings.",
    "err.workspace.change_not_found": "Internal state is inconsistent (a Kraka bug).",
    "err.workspace.cleaned": "This worktree's directory was cleaned up. Recreate it first.",
    "err.workspace.not_active": "This workspace does not exist or was removed.",
    "err.workspace.path_denied": "This path is on the deny-read list.",
    "err.workspace.path_outside_root": "This path points outside the workspace.",
    "local.client.client_too_old":
      "This client is not compatible with the Kraka service version; update the client.",
    "local.client.code_reused": "This pairing code was already used. Ask for a new one.",
    "local.client.connection_lost":
      "The connection dropped before this finished; try again after reconnecting.",
    "local.client.daemon_too_old":
      "The Kraka service is too old for this client to connect; update Kraka.",
    "local.client.desktop.core_crash_loop":
      "The desktop app's internal process keeps exiting; restart the desktop app.",
    "local.client.desktop.core_unavailable":
      "The desktop app's internal process is restarting; try again shortly. The last command's result is unknown, so please check.",
    "local.client.desktop.editor_not_found": "The configured editor was not found.",
    "local.client.env_changed":
      "The Kraka at this location is now a different environment, so the connection is paused. You can create a new record for it or disconnect.",
    "local.client.identity_changed":
      "This environment's Kraka identity changed, so the connection is paused. Someone may be impersonating it: trust the new identity only after verifying it (local), or pair again (remote).",
    "local.client.integrity_mismatch":
      "The received file does not match the digest Kraka gave, so it was not saved.",
    "local.client.needs_pairing":
      "This device is not paired with this Kraka yet (or must pair again).",
    "local.client.offline": "Not connected to Kraka, so this cannot be sent.",
    "local.client.pairing_abandoned": "This pairing was abandoned. Start again.",
    "local.client.pairing_refused": "The other side did not accept this pairing.",
    "local.client.pairing_waiting": "Waiting for approval on the host.",
    "local.client.scope_denied": "This device is not allowed to view this.",
    "local.client.scope_removed": "It has been deleted.",
    "local.client.tier_insufficient": "This device's permission level does not allow this.",
    "local.client.tls_mismatch":
      "This address presented a different certificate than the one recorded, so the connection is paused. Accept it only after verifying.",
    "local.generic": "Something went wrong ({name}).",
    "local.threads.conflict": "The conversation changed on another device. Try again.",
    "local.threads.invalid": "That change no longer applies to this conversation.",
    "local.web.catalog_changed": "The saved routes changed while connecting. Try again.",
    "local.web.insecure_context":
      "Open Kraka with an https address: over plain http to an IP, or with a certificate the browser does not trust, the browser provides neither device keys nor push.",
    "local.web.key_unusable":
      "The device key in this browser can no longer be used. Pair again, and revoke the old device from a device with full permission.",
    "local.web.maybe_lost":
      "If this browser was paired before, the browser may have cleared its device key: the old device is still in the device list, so revoke it from a device with full permission.",
    "local.web.origin_mismatch":
      "This page is not served from the address this browser trusts for Kraka. Open Kraka from your host's address.",
    "local.web.pair_bad_code": "The pairing code or link is not in the right format.",
    "local.web.storage_unavailable":
      "The browser does not let this site store data (private mode, or storage is full), so the device key cannot be saved.",
    "say.about.desktop": "Desktop",
    "say.about.os.linux": "Linux",
    "say.about.os.mac": "macOS",
    "say.about.os.other": "—",
    "say.about.os.windows": "Windows",
    "say.about.platform": "Platform",
    "say.about.version": "Version",
    "say.about.web": "Web",
    "say.addp.adding": "Adding {name}…",
    "say.addp.branch": "default branch {name}",
    "say.addp.choosing": "Choose a folder in the system dialog…",
    "say.addp.creates": "Creates {folders} in {base}",
    "say.addp.crumbs": "Where you are",
    "say.addp.destination": "Destination",
    "say.addp.empty_folder": "No folders here",
    "say.addp.filter_placeholder": "Filter folders",
    "say.addp.git_init": "Initialise a Git repository",
    "say.addp.group.recent": "Recent",
    "say.addp.group.sources": "Sources",
    "say.addp.in_folder": "In {path}",
    "say.addp.is_git": "Git repository",
    "say.addp.is_project": "already a project",
    "say.addp.key.back": "back",
    "say.addp.key.complete": "complete",
    "say.addp.key.enter": "open folder",
    "say.addp.key.here": "this folder",
    "say.addp.key.move": "move",
    "say.addp.key.row": "highlighted",
    "say.addp.key.select": "choose",
    "say.addp.key.typed": "typed path",
    "say.addp.key.up": "up",
    "say.addp.keys": "Keys",
    "say.addp.location": "Location",
    "say.addp.looking": "Looking up…",
    "say.addp.name_label": "Project name",
    "say.addp.no_folder_match": "No matching folders",
    "say.addp.no_match": "Nothing matches",
    "say.addp.path_label": "Folder path",
    "say.addp.place.home": "home",
    "say.addp.place.project": "project",
    "say.addp.place.projects": "projects",
    "say.addp.place.recent": "recent",
    "say.addp.place.root": "drive",
    "say.addp.places_label": "Places",
    "say.addp.reading": "Reading folders…",
    "say.addp.relation.contains": "Contains the project {names}",
    "say.addp.relation.inside": "Inside the project {names}",
    "say.addp.repo_label": "Repository",
    "say.addp.repo_placeholder": "URL or owner/repo",
    "say.addp.source.github": "GitHub repository",
    "say.addp.source.github_hint": "Clone by owner/repo or from your repositories",
    "say.addp.source.local": "Local folder",
    "say.addp.source.local_hint": "Browse a folder on the host",
    "say.addp.source.new": "New project",
    "say.addp.source.new_hint": "Start a new repository from a name",
    "say.addp.source.url": "Git URL",
    "say.addp.source.url_hint": "Clone from a remote URL",
    "say.addp.sources_placeholder": "Type a path, a Git URL or owner/repo",
    "say.addp.target": "Folder {path}",
    "say.addp.title": "Add project",
    "say.addp.visibility.internal": "internal",
    "say.addp.visibility.private": "private",
    "say.addp.visibility.public": "public",
    "say.addp.yours": "Your repositories",
    "say.agents.active": "{n} active",
    "say.agents.asks": "{n} waiting for you",
    "say.agents.asks_you": "Asks you",
    "say.agents.brought": "From the sub-agent “{title}”:",
    "say.agents.ceiling": "Up to {mode}",
    "say.agents.ended": "{n} finished",
    "say.agents.from": "Delegated from “{title}”",
    "say.agents.from_unknown": "Delegated from another conversation",
    "say.agents.isolated": "Own worktree",
    "say.agents.more_ended": "{n} that finished earlier",
    "say.agents.more_queued": "{n} more queued",
    "say.agents.more_replies": "{n} earlier replies",
    "say.agents.native": "Runs inside this conversation; view only",
    "say.agents.no_match": "No sub-agent matches",
    "say.agents.reply": "Sub-agent reply",
    "say.agents.reply_from": "Reply from the sub-agent “{title}”",
    "say.agents.title": "Sub-agents",
    "say.agents.unfinished": "Did not finish",
    "say.agents.via": "Its sub-agent “{title}”",
    "say.agents.wants_run": "Wants to run",
    "say.agents.wants_secret": "Needs a secret from you",
    "say.ask.approval": "Needs approval",
    "say.ask.label": "Waiting on you",
    "say.ask.limit": "Usage limit reached",
    "say.ask.page": "{n} of {total}",
    "say.ask.plan": "Plan to confirm",
    "say.ask.question": "Question",
    "say.ask.resets": "Resets at {time}",
    "say.ask.review": "Done, to review",
    "say.ask.secret": "Needs a secret",
    "say.ask.uncertain_note": "The executor may not have received it. Nothing ran after it.",
    "say.clock.auto": "Automatic",
    "say.clock.example": "Times look like {time}.",
    "say.clock.h12": "12-hour",
    "say.clock.h24": "24-hour",
    "say.clock.title": "Time format",
    "say.composer.binding": "Agent and model",
    "say.composer.commands": "Commands",
    "say.composer.compact_hint": "what to keep",
    "say.composer.effort": "Thinking effort",
    "say.composer.effort_default": "Default",
    "say.composer.effort_level.high": "High",
    "say.composer.effort_level.low": "Low",
    "say.composer.effort_level.max": "Max",
    "say.composer.effort_level.medium": "Medium",
    "say.composer.effort_level.minimal": "Minimal",
    "say.composer.effort_level.xhigh": "Extra high",
    "say.composer.files": "Files",
    "say.composer.full_access_title": "Give this conversation full access?",
    "say.composer.label": "Message",
    "say.composer.mode.ask": "Ask",
    "say.composer.mode.edits": "Auto-edit",
    "say.composer.mode.open": "Full",
    "say.composer.model": "Model",
    "say.composer.no_match": "Nothing matches",
    "say.composer.option.fast": "Fast",
    "say.composer.option.thinking": "Thinking",
    "say.composer.placeholder": "Message",
    "say.composer.placeholder_new": "Say what you want done",
    "say.composer.policy": "Permissions",
    "say.composer.rename_hint": "new title",
    "say.composer.search": "Search",
    "say.composer.stopping": "Stopping",
    "say.composer.too_long": "The message is too long; it can be at most 1 MiB.",
    "say.conn.connected": "Connected",
    "say.conn.connecting": "Connecting to Kraka…",
    "say.conn.draining": "Stopping or upgrading",
    "say.conn.local": "This computer",
    "say.conn.offline": "Not connected",
    "say.conn.reconnecting": "Disconnected. Reconnecting in {seconds}s.",
    "say.conn.reconnecting_now": "Reconnecting…",
    "say.conn.remote": "Remote",
    "say.conn.safe_mode": "Safe mode",
    "say.conn.start_failed": "The local environment could not start",
    "say.conn.stopping": "Shutting down",
    "say.creation.cancelled": "{name} was not set up",
    "say.creation.cancelled_short": "cancelled",
    "say.creation.failed": "Could not set up {name}",
    "say.creation.failed_short": "failed",
    "say.creation.label": "Project setup",
    "say.creation.percent": "{n}%",
    "say.creation.stage.cloning": "Cloning",
    "say.creation.stage.initializing": "Setting up Git",
    "say.creation.stage.queued": "Waiting to start",
    "say.creation.stage.registering": "Adding the project",
    "say.creation.stage.validating": "Checking",
    "say.creation.stage.verifying": "Verifying",
    "say.creation.stage.writing": "Writing files",
    "say.ctxw.about": "context about {n}%",
    "say.ctxw.auto": "Compacts on its own at {at}",
    "say.ctxw.compact_does": "summarise earlier turns",
    "say.ctxw.tip": "{used} of {window} tokens",
    "say.ctxw.tip_about": "{used} of about {window} tokens",
    "say.ctxw.word": "context {n}%",
    "say.desk.ask":
      "{n, plural, one {# conversation is still running} other {# conversations are still running}}",
    "say.desk.ask_detail":
      "They can keep running in the background after {name} quits, or stop now. {name} remembers your choice.",
    "say.desk.running": "{n, plural, one {# conversation running} other {# conversations running}}",
    "say.desk.waiting": "{n} waiting for you",
    "say.dev.check_code": "Check that the other screen shows the same code.",
    "say.dev.expired": "This invitation expired",
    "say.dev.expires_minutes": "Expires in {n, plural, one {# minute} other {# minutes}}",
    "say.dev.expires_seconds": "Expires in {n, plural, one {# second} other {# seconds}}",
    "say.dev.forget_body":
      "This browser loses access now and needs a new invitation to connect again.",
    "say.dev.forget_body_local":
      "Kraka can't be told right now, so it keeps listing this device until its owner removes it. This browser loses access now and needs a new invitation to connect again.",
    "say.dev.forget_title": "Forget this device?",
    "say.dev.full_access": "Paired devices have full access",
    "say.dev.full_access_off":
      "Paired devices see and change only the projects they were invited to; a device invited to the whole environment can do nothing.",
    "say.dev.full_access_on":
      "Paired devices see and change every project and thread, as this device does.",
    "say.dev.idle_after": "After {n, plural, one {# minute} other {# minutes}}",
    "say.dev.idle_exit": "Stop when idle",
    "say.dev.idle_exit_body":
      "Kraka runs in the background and stops after this long with no window open, nothing running and Tailscale off.",
    "say.dev.idle_never": "Never",
    "say.dev.label": "{app} on {system}",
    "say.dev.list": "Devices",
    "say.dev.loopback_only": "This address works only on this computer",
    "say.dev.network_only": "The device must be on the same network",
    "say.dev.never_seen": "not seen yet",
    "say.dev.no_address": "No address another device can reach yet",
    "say.dev.none": "No other devices yet",
    "say.dev.online": "online",
    "say.dev.pair_again": "needs to pair again",
    "say.dev.paired_as": "Paired as {name}",
    "say.dev.reach": "Reach through Tailscale",
    "say.dev.reach.at": "Published at {origin}",
    "say.dev.reach.off": "off",
    "say.dev.reach.on": "on",
    "say.dev.reach.starting": "turning on",
    "say.dev.reach.unavailable": "unavailable",
    "say.dev.renews": "Its key renews on its own",
    "say.dev.renews_on": "Its key renews on its own before {date}",
    "say.dev.requests": "Requests",
    "say.dev.revoke_body": "It is disconnected now and needs a new invitation to connect again.",
    "say.dev.revoke_title": "Revoke {name}?",
    "say.dev.scan": "Scan with the other device, or open the address",
    "say.dev.seen": "seen {when}",
    "say.dev.tailnet_only": "The device must be on the same tailnet",
    "say.dev.this_device": "this device",
    "say.dev.unnamed": "A new device",
    "say.dev.wants": "{name} wants to connect",
    "say.exec.add.added": "Added",
    "say.exec.add.adding": "Adding",
    "say.exec.add.agents": "ACP agents",
    "say.exec.add.another": "Another account",
    "say.exec.add.back": "Back",
    "say.exec.add.command": "Custom command",
    "say.exec.add.command_line": "Command",
    "say.exec.add.command_needed": "Enter the command that starts the agent",
    "say.exec.add.crumbs": "Location",
    "say.exec.add.keys": "Keys",
    "say.exec.add.name_needed": "Enter a name",
    "say.exec.add.none": "Nothing matches",
    "say.exec.add.pick": "Select",
    "say.exec.add.search": "Search executors and agents",
    "say.exec.added": "Manual",
    "say.exec.advised": "{version} recommended",
    "say.exec.automatic": "Automatic",
    "say.exec.ceiling": "Allow up to",
    "say.exec.checking": "Checking",
    "say.exec.copied": "Copied",
    "say.exec.default_auto": "Chosen by the executor",
    "say.exec.default_model": "Default model",
    "say.exec.defaults": "New conversations",
    "say.exec.empty": "None",
    "say.exec.enabled": "Enabled",
    "say.exec.endpoint": "Server address",
    "say.exec.forget_body":
      "It leaves the model menu. Threads that used it keep their history but cannot continue with it.",
    "say.exec.forget_title": "Forget {name}?",
    "say.exec.found": "Detected",
    "say.exec.group.absent": "Not installed",
    "say.exec.group.installed": "Installed",
    "say.exec.home": "Home directory",
    "say.exec.launch": "Launch arguments",
    "say.exec.name": "Name",
    "say.exec.next": "Next step",
    "say.exec.no_variables": "None set",
    "say.exec.none": "No executors found on this computer",
    "say.exec.none_ready": "No executor is ready yet",
    "say.exec.secret": "Secret",
    "say.exec.secret_saved": "Saved",
    "say.exec.shown": "Show {name} in the model menu",
    "say.exec.signin.cancelled": "Sign-in cancelled",
    "say.exec.signin.code": "Open this address and enter the code",
    "say.exec.signin.done": "Signed in",
    "say.exec.signin.expired": "The sign-in expired",
    "say.exec.signin.failed": "Sign-in did not finish",
    "say.exec.signin.open": "Open this address and sign in",
    "say.exec.signin.starting": "Starting sign-in",
    "say.exec.signin.verifying": "Confirming the sign-in",
    "say.exec.start_mode": "Start in",
    "say.exec.state.disabled": "turned off",
    "say.exec.state.failing": "not starting",
    "say.exec.state.missing": "not installed",
    "say.exec.state.ready": "ready",
    "say.exec.state.signedOut": "not signed in",
    "say.exec.state.unknown": "not checked yet",
    "say.exec.state.updateNeeded": "update needed",
    "say.exec.step.check": "It did not pass its last check",
    "say.exec.step.enable": "It is turned off for this environment",
    "say.exec.step.install": "Install it in a terminal",
    "say.exec.step.install_url": "Install it, then check again",
    "say.exec.step.sign_in": "Sign in in a terminal",
    "say.exec.step.sign_in_here": "Sign in to use it here",
    "say.exec.step.sign_in_owner": "Only the owner's device can sign in here",
    "say.exec.step.update": "Update it in a terminal",
    "say.exec.step.update_to": "Update it to {version} or later",
    "say.exec.still": "Still {state}",
    "say.exec.title": "{name} is {state}",
    "say.exec.toggle_unavailable": "This Kraka can't turn executors on or off yet.",
    "say.exec.usable": "ready to use",
    "say.exec.context": "{n} context",
    "say.exec.default": "Default",
    "say.exec.gone": "This executor is no longer here",
    "say.exec.last_checked": "Last checked",
    "say.exec.model_count": "Models {n}",
    "say.exec.models": "Models",
    "say.exec.path": "Path",
    "say.exec.program": "Program",
    "say.exec.variable_name": "Variable name",
    "say.exec.variable_value": "Value",
    "say.exec.variables": "Environment variables",
    "say.frame.attention": "A conversation is waiting for you",
    "say.frame.navigation": "Navigation",
    "say.handoff.preparing_summary": "Preparing the summary…",
    "say.handoff.switch_title": "Switch to {name}?",
    "say.home.navigation_hint": "Conversations that need you show up here.",
    "say.home.nothing": "No conversations",
    "say.home.title": "Conversations",
    "say.input.attachment_too_large": "Each attachment can be at most 5 MiB.",
    "say.input.outbox_confirm": "The conversation has moved on. Send anyway?",
    "say.keys.browser": "The browser keeps {keys} for itself. It works in the desktop app.",
    "say.keys.chip": "{keys}, shortcut for “{name}”. Press Enter to change it.",
    "say.keys.customized": "Changed",
    "say.keys.description":
      "Select a shortcut and press new keys to change it. Changes apply at once and are kept on this device.",
    "say.keys.editing": "Press new keys. Esc cancels.",
    "say.keys.group.conversations": "Conversations",
    "say.keys.group.conversations_description": "Start, find and move between conversations",
    "say.keys.group.general": "General",
    "say.keys.group.general_description": "Settings, history and focus",
    "say.keys.group.tabs": "Tabs",
    "say.keys.group.tabs_description": "Open, close and move between tabs",
    "say.keys.group.view": "View",
    "say.keys.group.view_description": "The sidebar, the list and the look of the window",
    "say.keys.hint.appearance_mode": "Stops following the system",
    "say.keys.hint.attention": "One that asks for you or stopped with a problem",
    "say.keys.hint.focus_next": "Moves focus between the sidebar, the main area and the title bar",
    "say.keys.hint.focus_previous": "The same, in reverse order",
    "say.keys.hint.jump": "In the order of the list",
    "say.keys.hint.new_in_project": "In the project of the open conversation",
    "say.keys.hint.open_conversation": "Acts on the open conversation",
    "say.keys.hint.search": "Searches the conversation list",
    "say.keys.hint.tab_select": "In the order of the tab bar; 9 is always the last tab",
    "say.keys.jump_item": "Conversation {n}",
    "say.keys.no_match": "No shortcut matches.",
    "say.keys.none": "None",
    "say.keys.plain.mac": "Hold ⌘, ⌥ or ⌃ with the key. On its own it would type.",
    "say.keys.plain.other": "Hold Ctrl or Alt with the key. On its own it would type.",
    "say.keys.press_to_search": "Press keys to search",
    "say.keys.recording": "Press keys…",
    "say.keys.reserved": "{keys} is {what}. It can’t be changed.",
    "say.keys.search": "Search shortcuts",
    "say.keys.system": "{keys} belongs to the system.",
    "say.keys.tab_item": "Tab {n}",
    "say.keys.tab_last": "Last tab",
    "say.keys.taken": "{keys} runs “{name}”. Use it here instead?",
    "say.keys.taken_by": "Now runs “{name}”",
    "say.keys.unused": "{keys} isn’t used yet.",
    "say.keys.web": "The browser keeps some keys for itself; those are left out here.",
    "say.lang.applies": "Takes effect right away.",
    "say.lang.choice": "Display language",
    "say.lang.follows_system.desktop": "Follows the order of languages in your system settings.",
    "say.lang.follows_system.web": "Follows the order of languages in your browser settings.",
    "say.lang.name": "English",
    "say.lang.system": "System ({name})",
    "say.lang.system_drawn": "Menu items and dialogs drawn by the system keep the system language.",
    "say.list.card.created": "Created",
    "say.list.card.executor": "Executor",
    "say.list.count": "{n, plural, one {# conversation} other {# conversations}}",
    "say.list.failed": "That did not work: {reason}",
    "say.list.loading": "Loading…",
    "say.list.no_match": "No matching conversations",
    "say.list.phrase_pair": "{first}, {next}",
    "say.list.pinned": "Pinned",
    "say.list.remove.body": "Once deleted it leaves the list and cannot be restored.",
    "say.list.remove.title": "Delete this conversation?",
    "say.list.rename_title": "Conversation title",
    "say.list.search_label": "Search conversations",
    "say.list.untitled": "Untitled conversation",
    "say.look.description": "Choose how Kraka looks and reads across the app.",
    "say.look.font.geist": "Geist",
    "say.look.font.geist_mono": "Geist Mono",
    "say.look.font.geist_serif": "Geist Serif",
    "say.look.font.serif": "Serif",
    "say.look.font.system": "System",
    "say.look.font.system_mono": "System Mono",
    "say.look.font.theme_mono": "Theme mono",
    "say.look.font.theme_sans": "Theme sans",
    "say.look.font.theme_serif": "Theme serif",
    "say.look.font_preset.geist": "Geist",
    "say.look.font_preset.reading": "Serif reading",
    "say.look.font_preset.system": "System fonts",
    "say.look.mode.description": "Follow the system or keep one mode.",
    "say.look.mode.modes.dark": "Dark",
    "say.look.mode.modes.light": "Light",
    "say.look.mode.modes.system": "System",
    "say.look.mode.title": "Color mode",
    "say.look.theme.accent": "Accent color",
    "say.look.theme.accent_auto":
      "Decided by the theme: a theme with a color of its own uses it, the others use the system accent.",
    "say.look.theme.accent_system.linux": "Follows the accent color of your desktop.",
    "say.look.theme.accent_system.mac": "Change it in System Settings › Appearance.",
    "say.look.theme.accent_system.other": "Follows the accent color of your system.",
    "say.look.theme.accent_system.windows": "Change it in Settings › Personalization › Colors.",
    "say.look.theme.accent_theme": "The theme's primary color and focus ring.",
    "say.look.theme.accents.auto": "Auto",
    "say.look.theme.accents.system": "System",
    "say.look.theme.accents.theme": "Theme",
    "say.look.theme.copied": "The theme's CSS was copied.",
    "say.look.theme.copy_failed": "The CSS could not be copied.",
    "say.look.theme.editing": "tweakcn opens in your browser.",
    "say.look.theme.editing_copied":
      "tweakcn opens in your browser. The CSS was copied: paste it into tweakcn's Import.",
    "say.look.theme.groups.base": "Built in",
    "say.look.theme.groups.saved": "Imported",
    "say.look.theme.groups.tweakcn": "tweakcn",
    "say.look.theme.importing.code": "Theme code",
    "say.look.theme.importing.default_name": "Imported theme",
    "say.look.theme.importing.description":
      "Paste a theme's code from tweakcn: the CSS for Tailwind v4 or v3, or the theme's JSON. Nothing is downloaded.",
    "say.look.theme.importing.full":
      "The library is full at {limit, plural, one {# theme} other {# themes}}. Delete one first.",
    "say.look.theme.importing.ignored": "Not part of the theme format, ignored: {names}",
    "say.look.theme.importing.invalid":
      "No theme found. Paste the CSS with its :root and .dark blocks, or the theme's JSON.",
    "say.look.theme.importing.name": "Name",
    "say.look.theme.importing.no_dark": "No dark colors found: dark mode uses the light colors.",
    "say.look.theme.importing.preview": "Preview",
    "say.look.theme.importing.title": "Import a theme",
    "say.look.theme.importing.unusable": "Not valid, the default is used: {names}",
    "say.look.theme.name": "Name",
    "say.look.theme.no_match": "No theme matches.",
    "say.look.theme.remove_hint": "{name} will be removed from the library.",
    "say.look.theme.remove_hint_current":
      "{name} will be removed from the library, and the app switches back to the default theme.",
    "say.look.theme.remove_title": "Delete theme?",
    "say.look.theme.rename_title": "Rename theme",
    "say.look.theme.search": "Search themes",
    "say.look.theme.title": "Theme",
    "say.look.transparency.advanced": "Advanced translucency",
    "say.look.transparency.auto_material":
      "The sidebar and title bar let some of the desktop through; the content stays opaque.",
    "say.look.transparency.auto_wallpaper": "Balanced for legibility over the wallpaper.",
    "say.look.transparency.background": "Window background",
    "say.look.transparency.background_hints.solid":
      "The window is opaque and shows only the theme's colors.",
    "say.look.transparency.background_hints.translucent":
      "The desktop shows faintly through the window, and the colors still follow the theme.",
    "say.look.transparency.background_hints.wallpaper": "Your wallpaper is behind the interface.",
    "say.look.transparency.backgrounds.solid": "Solid",
    "say.look.transparency.backgrounds.translucent": "Translucent",
    "say.look.transparency.backgrounds.wallpaper": "Wallpaper",
    "say.look.transparency.custom": "Set how much shows through each surface.",
    "say.look.transparency.groups.floating": "Floating surfaces",
    "say.look.transparency.groups.window": "Window surfaces",
    "say.look.transparency.inactive": "Translucent when inactive",
    "say.look.transparency.inactive_hint": "Keep the material while another window is in front.",
    "say.look.transparency.levels": "Surface opacity",
    "say.look.transparency.material": "System material",
    "say.look.transparency.material_hint":
      "The translucent materials that come with the system; each looks a little different.",
    "say.look.transparency.material_reduced": "Solid while the system reduces transparency.",
    "say.look.transparency.materials.acrylic": "Acrylic",
    "say.look.transparency.materials.auto": "Default",
    "say.look.transparency.materials.content": "Content",
    "say.look.transparency.materials.fullscreen_ui": "Full-screen UI",
    "say.look.transparency.materials.header": "Header",
    "say.look.transparency.materials.hud": "HUD",
    "say.look.transparency.materials.menu": "Menu",
    "say.look.transparency.materials.mica": "Mica",
    "say.look.transparency.materials.popover": "Popover",
    "say.look.transparency.materials.selection": "Selection",
    "say.look.transparency.materials.sheet": "Sheet",
    "say.look.transparency.materials.sidebar": "Sidebar",
    "say.look.transparency.materials.solid": "Solid",
    "say.look.transparency.materials.tabbed": "Mica Alt",
    "say.look.transparency.materials.titlebar": "Title bar",
    "say.look.transparency.materials.tooltip": "Tooltip",
    "say.look.transparency.materials.under_page": "Under page",
    "say.look.transparency.materials.under_window": "Under window",
    "say.look.transparency.materials.window": "Window",
    "say.look.transparency.nothing": "Nothing shows through yet: show a wallpaper.",
    "say.look.transparency.nothing_material":
      "Nothing shows through yet: make the window background translucent or show a wallpaper.",
    "say.look.transparency.opaque":
      "Surfaces stay opaque while the system reduces transparency or increases contrast.",
    "say.look.transparency.sources.auto": "Automatic",
    "say.look.transparency.sources.custom": "Custom",
    "say.look.transparency.surfaces.blur.hint":
      "Soften what shows through translucent surfaces and menus.",
    "say.look.transparency.surfaces.blur.label": "Glass blur",
    "say.look.transparency.surfaces.blur.title": "Glass blur",
    "say.look.transparency.surfaces.content.hint": "The area behind pages and settings.",
    "say.look.transparency.surfaces.content.label": "Content opacity",
    "say.look.transparency.surfaces.content.title": "Content",
    "say.look.transparency.surfaces.menus.hint": "Lists, menus and confirmations.",
    "say.look.transparency.surfaces.menus.label": "Menu opacity",
    "say.look.transparency.surfaces.menus.title": "Menus and dialogs",
    "say.look.transparency.surfaces.panels.hint": "Sections and cards inside the content.",
    "say.look.transparency.surfaces.panels.label": "Panel opacity",
    "say.look.transparency.surfaces.panels.title": "Panels",
    "say.look.transparency.surfaces.sidebar.hint": "Navigation and the top of the window.",
    "say.look.transparency.surfaces.sidebar.label": "Sidebar opacity",
    "say.look.transparency.surfaces.sidebar.title": "Sidebar and title bar",
    "say.look.transparency.title": "Transparency",
    "say.look.typography.advanced": "Advanced typography",
    "say.look.typography.code": 'const config = await load("settings.json")',
    "say.look.typography.code_font": "Code font",
    "say.look.typography.code_font_hint": "Code, terminals and technical values.",
    "say.look.typography.content_font": "Content font",
    "say.look.typography.content_font_hint": "Messages and longer reading.",
    "say.look.typography.densities.comfortable": "Comfortable",
    "say.look.typography.densities.compact": "Compact",
    "say.look.typography.density": "Density",
    "say.look.typography.density_hint": "The spacing of controls and navigation.",
    "say.look.typography.ligatures": "Code ligatures",
    "say.look.typography.ligatures_hint": "Combine supported programming symbol sequences.",
    "say.look.typography.line_height": "Line height",
    "say.look.typography.optical_sizing": "Optical sizing",
    "say.look.typography.optical_sizing_hint":
      "Let variable fonts adapt their shapes to each size.",
    "say.look.typography.preset": "Font preset",
    "say.look.typography.preset_hints.geist":
      "Geist for the interface and content, Geist Mono for code.",
    "say.look.typography.preset_hints.reading":
      "A serif for content; the interface and code keep the system fonts.",
    "say.look.typography.preset_hints.system":
      "The system fonts for the interface, content and code.",
    "say.look.typography.role": "Text role",
    "say.look.typography.roles.code": "Code",
    "say.look.typography.roles.content_body": "Content body",
    "say.look.typography.roles.content_small": "Supporting content",
    "say.look.typography.roles.heading": "Heading",
    "say.look.typography.roles.heading_small": "Small heading",
    "say.look.typography.roles.kbd": "Keyboard shortcut",
    "say.look.typography.roles.ui_body": "Interface body",
    "say.look.typography.roles.ui_caption": "Interface caption",
    "say.look.typography.roles.ui_label": "Interface label",
    "say.look.typography.roles.ui_micro": "Interface micro text",
    "say.look.typography.roles.ui_nano": "Interface nano text",
    "say.look.typography.roles.ui_title": "Interface title",
    "say.look.typography.sample": "A clear interface makes complex work feel calm.",
    "say.look.typography.scale": "Font scale",
    "say.look.typography.scale_hint.mac":
      "Scales every text role while keeping its hierarchy. ⌘+ and ⌘− zoom the whole window.",
    "say.look.typography.scale_hint.other":
      "Scales every text role while keeping its hierarchy. Ctrl+Plus and Ctrl+Minus zoom the whole window.",
    "say.look.typography.size": "Font size",
    "say.look.typography.source": "Font source",
    "say.look.typography.source_hint": "The theme's fonts, a preset, or your own choice.",
    "say.look.typography.sources.custom": "Custom",
    "say.look.typography.sources.preset": "Preset",
    "say.look.typography.sources.theme": "Theme",
    "say.look.typography.theme_fonts": "This theme uses {sans} and {mono}.",
    "say.look.typography.title": "Typography",
    "say.look.typography.ui_font": "Interface font",
    "say.look.typography.ui_font_hint": "Navigation, controls and labels.",
    "say.look.typography.weight": "Font weight",
    "say.look.typography.weights.400": "Regular",
    "say.look.typography.weights.500": "Medium",
    "say.look.typography.weights.600": "Semibold",
    "say.look.wallpaper.advanced": "Advanced wallpaper",
    "say.look.wallpaper.assignment": "Wallpaper for",
    "say.look.wallpaper.blur": "Image blur",
    "say.look.wallpaper.blur_hint": "Soften detail behind the interface.",
    "say.look.wallpaper.clear_hint":
      "All {amount} images will be removed. Your other appearance settings stay as they are.",
    "say.look.wallpaper.clear_title": "Clear the wallpaper library?",
    "say.look.wallpaper.drop": "Drop images to add them",
    "say.look.wallpaper.empty_hint": "Drop JPG or PNG images here, or choose them from a folder.",
    "say.look.wallpaper.empty_title": "No wallpapers yet",
    "say.look.wallpaper.failed": "The wallpaper library could not be changed.",
    "say.look.wallpaper.fit": "Image fit",
    "say.look.wallpaper.fit_hint": "How the image fills the window.",
    "say.look.wallpaper.fits.contain": "Contain",
    "say.look.wallpaper.fits.cover": "Cover",
    "say.look.wallpaper.fits.stretch": "Stretch",
    "say.look.wallpaper.fits.tile": "Tile",
    "say.look.wallpaper.focal": "Focal point",
    "say.look.wallpaper.focal_hint": "The anchor kept in view when the image is cropped.",
    "say.look.wallpaper.for_dark": "Dark",
    "say.look.wallpaper.for_light": "Light",
    "say.look.wallpaper.full": "The library is full at {limit} images.",
    "say.look.wallpaper.hidden": "Hidden while the system increases contrast.",
    "say.look.wallpaper.imported.added":
      "Added {added, plural, one {# wallpaper} other {# wallpapers}}.",
    "say.look.wallpaper.imported.none": "No wallpapers were added.",
    "say.look.wallpaper.imported.skipped":
      "{done} Skipped {skipped, plural, one {# file} other {# files}}: duplicates, other formats or too large.",
    "say.look.wallpaper.in_dark": "Shown in dark mode",
    "say.look.wallpaper.in_light": "Shown in light mode",
    "say.look.wallpaper.opacity": "Image opacity",
    "say.look.wallpaper.opacity_hint": "Blend the image with the theme background.",
    "say.look.wallpaper.overlay": "Color overlay",
    "say.look.wallpaper.overlay_hint":
      "Tint the image with the theme background or a neutral color.",
    "say.look.wallpaper.overlays.dark": "Dark",
    "say.look.wallpaper.overlays.light": "Light",
    "say.look.wallpaper.overlays.none": "None",
    "say.look.wallpaper.overlays.theme": "Theme",
    "say.look.wallpaper.point.0": "Top left",
    "say.look.wallpaper.point.1": "Top",
    "say.look.wallpaper.point.2": "Top right",
    "say.look.wallpaper.point.3": "Left",
    "say.look.wallpaper.point.4": "Center",
    "say.look.wallpaper.point.5": "Right",
    "say.look.wallpaper.point.6": "Bottom left",
    "say.look.wallpaper.point.7": "Bottom",
    "say.look.wallpaper.point.8": "Bottom right",
    "say.look.wallpaper.remove_hint": "{name} will be removed from the wallpaper library.",
    "say.look.wallpaper.remove_title": "Remove wallpaper?",
    "say.look.wallpaper.same_as_light": "Same as light",
    "say.look.wallpaper.show": "Show wallpaper",
    "say.look.wallpaper.show_hint": "Keep the library and assignments while hiding the image.",
    "say.look.wallpaper.tint": "Overlay strength",
    "say.look.wallpaper.tint_hint": "How strongly the overlay shapes the image.",
    "say.look.wallpaper.title": "Wallpaper",
    "say.mach.add_title": "Add a machine",
    "say.mach.added": "{name} is added",
    "say.mach.approve_there":
      "Approve it in Settings → Devices there, or run kraka device approve {code}",
    "say.mach.approving": "Approving…",
    "say.mach.browser_note":
      "Only machines in the same Tailscale network can be added from this page.",
    "say.mach.code_here": "This computer",
    "say.mach.code_there": "On {host}",
    "say.mach.codes_differ": "The codes differ. Do not approve; cancel and try again",
    "say.mach.compare": "Check that the other machine shows this code",
    "say.mach.compare_ssh": "Approve only if both codes are the same",
    "say.mach.composer_offline": "{name} is offline. Reconnecting…",
    "say.mach.composer_outdated": "{name} needs an update",
    "say.mach.connecting": "Connecting to the machine…",
    "say.mach.link": "Invite link",
    "say.mach.link_placeholder": "Paste the invite link from the other machine",
    "say.mach.list": "Machines",
    "say.mach.machine": "Machine",
    "say.mach.missing_title": "This machine is not added",
    "say.mach.name": "Name on this computer",
    "say.mach.offline_word": "offline",
    "say.mach.pick_title": "Add to which machine?",
    "say.mach.problem.declined": "The other machine declined",
    "say.mach.problem.expired": "The invite has expired or was already used",
    "say.mach.problem.hostKey":
      "This host's key is not known yet; connect to it once in a terminal to check it",
    "say.mach.problem.hostKeyChanged":
      "This host's key has changed; check it in a terminal before connecting",
    "say.mach.problem.install": "Install Kraka on that machine first",
    "say.mach.problem.known": "This machine is already added",
    "say.mach.problem.login": "SSH asks for a password or code here; set up key-based login",
    "say.mach.problem.malformed": "This is not an invite link",
    "say.mach.problem.mismatch": "The machine at that address is not the one in the invite",
    "say.mach.problem.notSecure": "Only https invite links can be added",
    "say.mach.problem.other": "The machine could not be added",
    "say.mach.problem.otherNetwork": "That machine is not in the same Tailscale network",
    "say.mach.problem.outdated": "That machine needs an update",
    "say.mach.problem.pageNotLinkable": "This page cannot add machines; open it through Tailscale",
    "say.mach.problem.ssh": "SSH could not connect",
    "say.mach.problem.unavailable": "Adding machines is not available here yet",
    "say.mach.problem.unreachable": "The machine could not be reached",
    "say.mach.reach.address": "At {host}",
    "say.mach.reach.page": "Served this page",
    "say.mach.reach.ssh": "Over SSH to {host}",
    "say.mach.reach.this": "On this computer",
    "say.mach.reading_code": "Reading the code there…",
    "say.mach.remove_body":
      "Its projects and conversations leave this window. Nothing on the machine is deleted.",
    "say.mach.remove_title": "Remove {name}?",
    "say.mach.ssh.checking": "Checking the machine…",
    "say.mach.ssh.forwarding": "Opening the SSH tunnel…",
    "say.mach.ssh.installing": "Copying Kraka to the machine…",
    "say.mach.ssh.inviting": "Creating an invite there…",
    "say.mach.ssh.starting": "Starting Kraka there…",
    "say.mach.ssh_host": "SSH host",
    "say.mach.ssh_placeholder": "A host from your SSH config, or user@host:port",
    "say.mach.status.connecting": "Connecting",
    "say.mach.status.offline": "Offline",
    "say.mach.status.online": "Online",
    "say.mach.status.outdated": "Needs an update",
    "say.mach.status.reconnecting": "Reconnecting",
    "say.mach.status.unpaired": "Not paired",
    "say.mach.this_computer": "This computer",
    "say.mach.waiting": "Waiting for approval on the other machine",
    "say.mach.way_link": "Invite",
    "say.mach.way_ssh": "Over SSH",
    "say.notify.blocked":
      "The system is not letting Kraka show banners. Allow it in the system’s notification settings.",
    "say.notify.choice": "Conversation alerts",
    "say.notify.denied":
      "Notifications are blocked for this page. Allow them in the browser’s site settings, or choose sound only.",
    "say.notify.hint": "When a conversation asks for you, finishes or fails.",
    "say.notify.mode.banner": "Banner",
    "say.notify.mode.both": "Banner and sound",
    "say.notify.mode.off": "Off",
    "say.notify.mode.sound": "Sound only",
    "say.notify.test_body": "Alerts look like this.",
    "say.notify.title": "Notifications",
    "say.notify.unsupported": "Notifications are not available here. Sound only still works.",
    "say.pair.web.environment": "Environment",
    "say.pair.web.key": "Identity key",
    "say.pair.web.link": "Pairing link",
    "say.pair.web.no_invite": "Open the pairing link your host printed, or paste it here.",
    "say.pair.web.step.approve": "Approve on the host",
    "say.pair.web.step.identify": "Confirm the host",
    "say.pair.web.step.request": "Request access",
    "say.pair.web.stopped":
      "Pairing is paused. Resume when you are ready to approve it on the host.",
    "say.pairx.code": "Check that the other screen shows this code",
    "say.pairx.environment": "Environment {id}",
    "say.pairx.name": "Name this device",
    "say.pairx.title": "Connect to Kraka",
    "say.pairx.trouble.declined": "The owner declined this device",
    "say.pairx.trouble.expired": "The invitation expired",
    "say.pairx.trouble.identityChanged": "The environment's identity changed",
    "say.pairx.trouble.keyExpired":
      "This device's key expired. Paste a new invitation to pair it again.",
    "say.pairx.trouble.offline": "Kraka cannot be reached",
    "say.pairx.trouble.outdated": "This environment is too old for this page",
    "say.pairx.trouble.reconnecting": "Reconnecting",
    "say.pairx.trouble.revoked":
      "The owner removed this device. Paste a new invitation to pair it again.",
    "say.pairx.trouble.unknownDevice":
      "Kraka no longer knows this device. Paste a new invitation to pair it again.",
    "say.pairx.waiting": "Waiting for the owner to allow it",
    "say.policy.full_access_warn":
      'Full access: no sandbox and no questions; protected paths do not apply, and "ask" command rules become deny.',
    "say.power.keep_awake": "Keep awake while working",
    "say.power.keep_awake_hint":
      "While a conversation runs and Kraka is open, the computer does not go to sleep. Closing a laptop’s lid still puts it to sleep.",
    "say.power.title": "Power",
    "say.project.none": "No project",
    "say.project.remove_body":
      "{n, plural, one {# conversation in this project will be deleted.} other {# conversations in this project will be deleted.}} Files on disk are not touched.",
    "say.project.remove_counting": "Counting the conversations that would be deleted…",
    "say.project.remove_title": "Remove {name}?",
    "say.project.rename_hint": "Leave empty to use the folder name",
    "say.queue.count": "{n} queued",
    "say.queue.paused": "Paused",
    "say.quota.balance": "Credits",
    "say.quota.failed": "Could not be read",
    "say.quota.left": "{span}: {percent}% left",
    "say.quota.none": "No account reports its limits",
    "say.quota.refresh": "Refresh",
    "say.quota.remaining": "Remaining",
    "say.quota.resets": "Resets {when}",
    "say.quota.scoped": "{scope} {span}",
    "say.quota.span.days": "{n}-day",
    "say.quota.span.fiveHour": "5 hours",
    "say.quota.span.hours": "{n}-hour",
    "say.quota.span.monthly": "Month",
    "say.quota.span.other": "Limit",
    "say.quota.span.weekly": "Week",
    "say.quota.unknown": "{span}: not known",
    "say.quota.unlimited": "Unlimited",
    "say.quota.unread": "Not read yet",
    "say.quota.unsupported": "{names} report no limits.",
    "say.quota.updated": "Updated {when}",
    "say.recent.title": "Recent folders",
    "say.repo.ahead": "{n} to push",
    "say.repo.barrier.detached": "The checkout is not on a branch. Switch to one to commit.",
    "say.repo.barrier.none": "This directory is not a git repository.",
    "say.repo.barrier.shared":
      "This conversation works in the main checkout. Committing from here needs its own worktree.",
    "say.repo.base_search": "Find a branch",
    "say.repo.branch_busy": "Branches can be switched once the reply finishes",
    "say.repo.branch_elsewhere": "In another worktree",
    "say.repo.branch_search": "Find or create a branch",
    "say.repo.check.failed": "Failed",
    "say.repo.check.other": "Finished",
    "say.repo.check.passed": "Passed",
    "say.repo.check.pending": "Running",
    "say.repo.check.waiting": "Awaiting approval",
    "say.repo.checks": "Checks",
    "say.repo.checks_partial": "Some checks could not be read",
    "say.repo.comments": "{n, plural, one {# comment} other {# comments}}",
    "say.repo.detached": "Detached at {tip}",
    "say.repo.files": "{n, plural, one {# file} other {# files}}",
    "say.repo.heading.branch": "Changes on this branch",
    "say.repo.heading.round": "Changes from the latest turn",
    "say.repo.heading.working": "Uncommitted changes",
    "say.repo.link_placeholder": "Paste a pull request link or number",
    "say.repo.message": "Commit message",
    "say.repo.no_branches": "No branches match",
    "say.repo.no_pulls": "No pull request is linked to this conversation",
    "say.repo.none": "None",
    "say.repo.panel": "Repository",
    "say.repo.pr_title": "Pull request title",
    "say.repo.publish_failed": "Publish failed",
    "say.repo.pull.closed": "Closed",
    "say.repo.pull.draft": "Draft",
    "say.repo.pull.merged": "Merged",
    "say.repo.pull.open": "Open",
    "say.repo.pull.unknown": "State unknown",
    "say.repo.selected": "{n} of {total} selected",
    "say.repo.signal.behind": "{n} behind",
    "say.repo.signal.dirty": "{n, plural, one {# change} other {# changes}}",
    "say.repo.signal.publishing": "Publishing",
    "say.repo.step.branch": "Branch",
    "say.repo.step.commit": "Commit",
    "say.repo.step.pull": "Pull request",
    "say.repo.step.push": "Push",
    "say.repo.step_state.done": "Done",
    "say.repo.step_state.failed": "Failed",
    "say.repo.step_state.noChanges": "Nothing to commit",
    "say.repo.step_state.running": "Running",
    "say.repo.step_state.verifying": "Verifying",
    "say.repo.step_state.waiting": "Waiting",
    "say.repo.tab.changes": "Changes",
    "say.repo.tab.pulls": "Pull requests",
    "say.repo.truncated": "Some changes are not shown",
    "say.repo.verdict.failed": "Checks failing",
    "say.repo.verdict.other": "Checks finished",
    "say.repo.verdict.passed": "Checks passed",
    "say.repo.verdict.pending": "Checks running",
    "say.repo.verdict.waiting": "Awaiting approval",
    "say.repo.watch": "Wake the agent when checks finish",
    "say.sample.add_rate_limiting_to_the_gateway": "Add rate limiting to the gateway",
    "say.sample.bump_dependencies": "Bump dependencies",
    "say.sample.child_approval": "Run the auth test suite",
    "say.sample.child_review": "Review the auth middleware for timing differences",
    "say.sample.child_tests": "Write tests for token comparison",
    "say.sample.convert_these_pngs_to_webp": "Convert these PNGs to WebP",
    "say.sample.design_the_conversation_sidebar": "Design the conversation sidebar",
    "say.sample.draft_the_release_notes": "Draft the release notes",
    "say.sample.explain_the_retry_budget": "Explain the retry budget",
    "say.sample.failure_overloaded": "The provider is overloaded.",
    "say.sample.fix_reconnect_after_sleep": "Fix reconnect after sleep",
    "say.sample.migrate_the_settings_store": "Migrate the settings store",
    "say.sample.onboarding_walkthrough": "Onboarding walkthrough",
    "say.sample.outline_the_migration_guide": "Outline the migration guide",
    "say.sample.plan_body":
      "## Plan\n\n1. Bump `tokio` and `hyper` together, since they share a release train.\n2. Run the full test suite and fix what breaks.\n3. Update the lockfile and note the change in the changelog.\n\nNothing outside `Cargo.toml` and `Cargo.lock` changes until step 2 passes.",
    "say.sample.plan_change": "Make the backoff saturate",
    "say.sample.plan_read": "Read the reconnect path",
    "say.sample.plan_title": "Upgrade the dependencies in three steps",
    "say.sample.plan_verify": "Run the reconnect tests",
    "say.sample.port_the_scheduler_tests": "Port the scheduler tests",
    "say.sample.refactor_the_row_projection": "Refactor the row projection",
    "say.sample.regex_for_log_timestamps": "Regex for log timestamps",
    "say.sample.review_the_auth_middleware": "Review the auth middleware",
    "say.sample.script_approval_command": "Run a command that reaches the network",
    "say.sample.script_approval_intro":
      "The migration needs the schema tool and a write outside the workspace.",
    "say.sample.script_checks_bench": "Benchmarks",
    "say.sample.script_checks_header": "Checks",
    "say.sample.script_checks_lint": "Lint",
    "say.sample.script_checks_tests": "Unit tests",
    "say.sample.script_checks_text": "Which checks should run before I report back?",
    "say.sample.script_cold_description": "Nothing in the page cache",
    "say.sample.script_cold_label": "Cold start",
    "say.sample.script_limiter_prompt":
      "The limiter lets through fewer requests than configured after a pause. Fix it and add a test.",
    "say.sample.script_limiter_reason":
      "The failing assertion is 9 against 10: one token short after a pause. `as_secs()` truncates, so 1.9 seconds earns one second's worth. Tokens must accumulate as a fraction.",
    "say.sample.script_limiter_result":
      "The refill truncated to whole seconds, so a pause of ==1.9 s== earned the tokens of ==1 s==.\n\n{limiter}\n\nTokens now accumulate as tokens~n+1~ = min(tokens~n~ + elapsed × rate, burst). I added `refills_fractions`, which pauses for 1.5 intervals and expects exactly 1.5 intervals of tokens.",
    "say.sample.script_migration_prompt":
      "Move the settings store to the versioned format, and keep old files readable.",
    "say.sample.script_migration_result":
      "The store now writes a `version` field and migrates on read:\n\n{settings}\n\nTwo cases decide what happens to a file:\n\nA file without a version\n: is treated as version 0, so every existing file still loads.\n\nA file from a newer build\n: is left untouched and reported, instead of being rewritten.\n\n::: details What each step is\nEach step is a pure function from one version to the next. The nine new tests run every step over a fixture file and compare the result field by field, so a step that forgets a field fails before that field is lost.\n:::\n\n> [!NOTE]\n> Nothing is migrated on disk until the next write. A user who only opens the app keeps their old file.",
    "say.sample.script_question_header": "Target",
    "say.sample.script_question_text": "Which start should I optimize for?",
    "say.sample.script_reconnect_intro":
      "I'll start with the reconnect path and the test that covers waking from sleep.",
    "say.sample.script_reconnect_prompt":
      "After the laptop wakes, the client stays on “reconnecting” forever. Find out why and fix it.",
    "say.sample.script_reconnect_reason":
      "The symptom is a reconnect loop that never succeeds after a suspend. Likely causes: a stale socket that is never closed, a backoff that grew without bound while asleep, or a cursor the daemon no longer accepts. I should read the reconnect path before guessing.",
    "say.sample.script_reconnect_result":
      "## What was wrong\n\nThe backoff timer measured elapsed time with a wall clock. While the machine slept, the clock jumped forward, so the next delay was computed from a duration of several hours and clamped to the maximum **every** time. The delay itself doubles on each attempt (250 ms × 2^n^, capped at 30 s), which is right — but only if the sequence starts at the first attempt.\n\n## The fix\n\n`resume` now starts a fresh backoff on wake and only keeps waiting on transient errors:\n\n{reconnect}\n\nThree things changed:\n\n1. The backoff is created inside `resume`, so a wake always begins at 250 ms.\n2. `is_transient` decides whether to retry. A revoked device is no longer retried forever.\n3. The cursor is passed in, so acknowledged commands are not replayed.\n\nA wake now costs one RTT instead of a full backoff window.[^wake] All six tests in `tests/reconnect.rs` pass, including `wakes_after_sleep`.\n\n*[RTT]: round-trip time\n[^wake]: The test suspends the runtime for two seconds, then asserts that the first retry arrives after 250 ms and not after the 30 s cap.",
    "say.sample.script_retry_prompt": "What does `retry_budget` do in the pool config?",
    "say.sample.script_retry_result":
      "It caps retries as a fraction of successful requests over the last ten seconds. With `retry_budget = 0.2`, at most one retry is sent for every five successes, so a failing upstream is not hit with a multiple of its normal load. It does not limit the *first* attempt of a request.",
    "say.sample.script_sidebar_prompt":
      "Write up how the conversation list decides which state a row shows, with the code that decides it.",
    "say.sample.script_sidebar_reason":
      "The rule lives in `signalOf`. I should read it and the tests, then explain the order of precedence with the code, not paraphrase it from memory.",
    "say.sample.script_sidebar_result":
      "# Where a conversation goes in the list\n\nThe control plane records obligations; the sidebar renders them. A conversation appears in exactly one place.\n\n## The four places\n\n| Place | When |\n|---|---|\n| Pinned | the person pinned it |\n| Needs you | an approval or question waits, a queue is held, or a turn failed or was interrupted |\n| Running | the daemon is working by itself: a running turn, a queued input, a job or a timer |\n| Returned | nothing is owed; grouped by project |\n\nArchived conversations sit in their own shelf at the bottom.\n\n## The rule\n\n{signalRule}\n\nThe `switch` has no `default`. A new status does not compile until the list says what it owes.\n\n## Precedence\n\n{signalOrder}\n\nA sub-agent obligation rises to the conversation that delegated it, so an ask from a child brings its parent into **Needs you**.\n\n## What a row shows\n\nA row carries an icon and a word for its state, and the ink of its title still tells the signal: `busy`, `asks` or `error`.\n\n{titleExample}\n\nLifecycle rows name their project. Rows in a project group name their branch. The card names the executor.\n\n## Checking it\n\n{testCommand}\n\n{signalTest}",
    "say.sample.script_startup_prompt":
      "Why is the cold start slow? Measure before changing anything.",
    "say.sample.script_startup_result":
      "Most of the time goes to opening the store. One trace is not a measurement, so I ran it ten times and took the median :bar_chart:\n\n| Phase | Before | After | Change |\n|---|---:|---:|---:|\n| Process start | 38 ms | 36 ms | −5% |\n| Open the store | 412 ms | 97 ms | −76% |\n| First snapshot | 151 ms | 148 ms | −2% |\n| First paint | 64 ms | 61 ms | −5% |\n\n### Where the time went\n\nThe store ran `PRAGMA integrity_check` on every open. That check reads the whole file, which is why the cost grows with the size of the history.\n\n### What I changed\n\n- The check now runs only after an unclean exit, when the previous instance did not write its shutdown marker.\n- A quick `PRAGMA quick_check` still runs on every open; it takes about 3 ms here.\n\n### What I did not change\n\nThe first snapshot is next on the list, but it is within the budget (`< 200 ms`), so I left it alone. See the [startup notes](https://example.com/docs/startup) for how the budget was chosen.\n\n::: warning What is still unchecked\n`quick_check` does not look at the indexes. A file copied while the daemon is writing can pass it and still fail on a query, which is why the full check after an unclean exit stays.\n:::",
    "say.sample.script_warm_description": "The second launch onwards",
    "say.sample.script_warm_label": "Warm start",
    "say.sample.spike_a_sqlite_replica": "Spike: a SQLite replica",
    "say.sample.split_the_build_into_stages": "Split the build into stages",
    "say.sample.summarize_the_week_s_notes": "Summarize the week's notes",
    "say.sample.bump_the_parser": "Bump the parser to 4.2",
    "say.sample.trace_the_slow_health_check": "Trace the slow health check",
    "say.sample.tune_the_connection_pool": "Tune the connection pool",
    "say.sample.why_is_the_cold_start_slow": "Why is the cold start slow?",
    "say.set.devices": "The browsers and computers that reach this environment.",
    "say.set.general": "Settings that apply across Kraka.",
    "say.set.machines": "The Kraka hosts this window works with.",
    "say.set.page.about": "About",
    "say.set.page.appearance": "Appearance",
    "say.set.page.devices": "Devices",
    "say.set.page.executors": "Executors",
    "say.set.page.general": "General",
    "say.set.page.keys": "Shortcuts",
    "say.set.page.machines": "Machines",
    "say.set.page.usage": "Usage",
    "say.set.quit": "When quitting with conversations running",
    "say.set.quit.ask": "Ask",
    "say.set.quit.keep": "Keep them running",
    "say.set.quit.stop": "Stop them",
    "say.set.region": "Language and Time",
    "say.set.save_error": "Changes could not be saved. Try again.",
    "say.set.title": "Settings",
    "say.start.base": "From {name}",
    "say.start.build_in": "What should we build in {project}?",
    "say.start.need_executor": "Choose an executor first",
    "say.start.need_model": "Choose a model first",
    "say.start.need_project": "Choose a project first",
    "say.start.new_worktree_hint":
      "A new branch from the main checkout, apart from other conversations",
    "say.start.pick_executor": "Choose an executor",
    "say.start.setting_up": "Setting up {project}",
    "say.start.work_on": "What should we work on?",
    "say.switch.carried":
      "{n, plural, one {# message carries} other {# messages carry}} over as a summary",
    "say.switch.coverage_unknown": "Some earlier history may not carry over",
    "say.switch.next_turn": "Takes effect from the next turn",
    "say.switch.partial":
      "{n, plural, one {# earlier message is} other {# earlier messages are}} left out",
    "say.switch.resume": "Its earlier session continues where it left off",
    "say.switch.window": "The summary is about {used} tokens of its {window} window",
    "say.tabs.label": "Tabs",
    "say.threads.archived": "Archived",
    "say.threads.archived_empty": "No archived conversations",
    "say.threads.card.branch": "Branch",
    "say.threads.card.project": "Project",
    "say.threads.clear": "Nothing needs you",
    "say.threads.clear_working":
      "{n, plural, one {# conversation is still working. It comes back here when it needs you or finishes.} other {# conversations are still working. They come back here when they need you or finish.}}",
    "say.threads.partial": "Some environments have not answered, so results may be missing.",
    "say.threads.reason.busy": "Can't snooze while it is working or waiting for approval",
    "say.threads.reason.outdated": "This environment needs an update for this action",
    "say.threads.reason.permission": "Needs permission to send in this conversation",
    "say.threads.scope_all": "All projects",
    "say.threads.settled": "Done",
    "say.threads.settled_at": "Done {time}",
    "say.threads.snooze_body":
      "It comes back early for an approval, a new question, a failed run, or a message or answer you send.",
    "say.threads.snooze_past": "Pick a time in the future",
    "say.threads.snooze_title": "Snooze until",
    "say.threads.snoozed": "Snoozed",
    "say.threads.state.answer": "Waiting for your answer",
    "say.threads.state.approval": "Waiting for your approval",
    "say.threads.state.check": "Finished, not yet reviewed",
    "say.threads.state.failure": "The turn failed",
    "say.threads.state.plan": "A plan is ready for review",
    "say.threads.state.preparation": "Preparing",
    "say.threads.state.quota": "Stopped at a usage limit",
    "say.threads.state.ready": "Ready",
    "say.threads.state.unknown": "Its state is unknown; take a look",
    "say.threads.state.wait": "Waiting on work it will resume from",
    "say.threads.state.work": "Working",
    "say.threads.todos": "{n, plural, one {# open request} other {# open requests}}",
    "say.threads.undone.archive": "Archived",
    "say.threads.undone.settle": "Marked as done",
    "say.threads.undone.snooze": "Snoozed",
    "say.threads.until": "Until {time}",
    "say.threads.working": "Working",
    "say.time.at": "{at, time}",
    "say.time.days": "{n}d",
    "say.time.hours": "{n}h",
    "say.time.minutes": "{n}m",
    "say.time.now": "now",
    "say.tl.answer_placeholder": "Type your answer",
    "say.tl.arguments": "Arguments",
    "say.tl.attachment": "{name} · {size}",
    "say.tl.callout.caution": "Caution",
    "say.tl.callout.danger": "Danger",
    "say.tl.callout.details": "Details",
    "say.tl.callout.important": "Important",
    "say.tl.callout.info": "Info",
    "say.tl.callout.note": "Note",
    "say.tl.callout.tip": "Tip",
    "say.tl.callout.warning": "Warning",
    "say.tl.changed_files": "{n, plural, one {# changed file} other {# changed files}}",
    "say.tl.child.cancelled": "Stopped",
    "say.tl.child.completed": "Done",
    "say.tl.child.failed": "Failed",
    "say.tl.child.queued": "Queued",
    "say.tl.child.waiting": "Needs approval",
    "say.tl.child.working": "Working",
    "say.tl.code": "Code",
    "say.tl.copied": "Copied",
    "say.tl.copy": "Copy",
    "say.tl.did.agent": "Delegated",
    "say.tl.did.command": "Ran",
    "say.tl.did.edit": "Edited",
    "say.tl.did.fetch": "Fetched",
    "say.tl.did.other": "Used",
    "say.tl.did.plan": "Updated the plan",
    "say.tl.did.read": "Read",
    "say.tl.did.search": "Searched",
    "say.tl.did.web_search": "Searched the web",
    "say.tl.diff_unavailable": "Changes are unavailable",
    "say.tl.doing.agent": "Delegating",
    "say.tl.doing.command": "Running",
    "say.tl.doing.edit": "Editing",
    "say.tl.doing.fetch": "Fetching",
    "say.tl.doing.other": "Using",
    "say.tl.doing.plan": "Updating the plan",
    "say.tl.doing.read": "Reading",
    "say.tl.doing.search": "Searching",
    "say.tl.doing.web_search": "Searching the web",
    "say.tl.empty": "Nothing has been said here yet.",
    "say.tl.empty_response": "No reply text",
    "say.tl.end.failed": "Failed",
    "say.tl.end.interrupted": "Interrupted",
    "say.tl.end.limit": "Usage limit reached",
    "say.tl.end.lost": "Lost contact with the agent",
    "say.tl.end.superseded": "Replaced by a newer attempt",
    "say.tl.end.uncertain": "Not confirmed as delivered",
    "say.tl.end.undelivered": "Not delivered",
    "say.tl.exit_code": "exit {code}",
    "say.tl.failed_count": "{n} failed",
    "say.tl.fresh": "New session",
    "say.tl.image": "Image",
    "say.tl.image_blocked": "Image not loaded: {url}",
    "say.tl.label": "Conversation",
    "say.tl.link_blocked": "This link cannot be opened: {url}",
    "say.tl.loading": "Loading…",
    "say.tl.loading_older": "Loading earlier turns…",
    "say.tl.mark.cleared": "Context cleared",
    "say.tl.mark.compact_failed": "Context compaction failed",
    "say.tl.mark.compacted": "Context compacted",
    "say.tl.mark.compacting": "Compacting context",
    "say.tl.mark.forked": "Forked from another conversation",
    "say.tl.mark.switched": "Switched to {name}",
    "say.tl.milliseconds": "{n} ms",
    "say.tl.minutes_seconds": "{m}m {s}s",
    "say.tl.more_work": "{n} more",
    "say.tl.no_output": "No output",
    "say.tl.note_back": "Back to reference {n}",
    "say.tl.note_ref": "Footnote {n}",
    "say.tl.notes": "Footnotes",
    "say.tl.output": "Output",
    "say.tl.plan_progress": "Tasks {done}/{total}",
    "say.tl.queued": "Queued",
    "say.tl.request.answered": "Answered",
    "say.tl.request.approved": "Approved",
    "say.tl.request.command": "Run a command",
    "say.tl.request.declined": "Declined",
    "say.tl.request.expired": "No longer needed",
    "say.tl.request.file": "Change files",
    "say.tl.request.other": "Use a tool",
    "say.tl.request.secret": "The agent needs a secret",
    "say.tl.request.secret_saved": "Saved securely",
    "say.tl.revert_body": "This turn is removed and the message returns to the composer.",
    "say.tl.revert_files_hint": "File changes made since then are undone too",
    "say.tl.revert_title": "Edit from here?",
    "say.tl.revert_turns":
      "This turn and the {n, plural, one {turn} other {# turns}} after it are removed, and the message returns to the composer.",
    "say.tl.rewound_turns": "{n} rewound turns",
    "say.tl.seconds": "{n}s",
    "say.tl.sending": "Sending",
    "say.tl.show_less": "Show less",
    "say.tl.show_more": "Show all",
    "say.tl.steer": "Steer",
    "say.tl.steer_pending": "Steer · waiting to be read",
    "say.tl.stopped_after": "You stopped after {time}",
    "say.tl.stopped_plain": "You stopped this response",
    "say.tl.subagents": "{n, plural, one {# subagent} other {# subagents}}",
    "say.tl.sum.agent": "{n, plural, one {started # subagent} other {started # subagents}}",
    "say.tl.sum.command": "{n, plural, one {ran # command} other {ran # commands}}",
    "say.tl.sum.edit": "{n, plural, one {made # edit} other {made # edits}}",
    "say.tl.sum.fetch": "{n, plural, one {fetched # page} other {fetched # pages}}",
    "say.tl.sum.other": "{n, plural, one {used # tool} other {used # tools}}",
    "say.tl.sum.plan": "updated the plan",
    "say.tl.sum.read": "{n, plural, one {read # file} other {read # files}}",
    "say.tl.sum.search": "{n, plural, one {searched # time} other {searched # times}}",
    "say.tl.sum.thought": "thought",
    "say.tl.sum.web_search":
      "{n, plural, one {searched the web # time} other {searched the web # times}}",
    "say.tl.thinking": "Thinking",
    "say.tl.thought": "Thought",
    "say.tl.tokens": "{n} tokens",
    "say.tl.tool.asked": "Asked",
    "say.tl.tool.background": "In the background",
    "say.tl.tool.created": "New",
    "say.tl.tool.empty_file": "The file is empty",
    "say.tl.tool.errors": "Error output",
    "say.tl.tool.files": "{n, plural, one {# file} other {# files}}",
    "say.tl.tool.lines": "Lines {first}–{last}",
    "say.tl.tool.lines_from": "From line {first}",
    "say.tl.tool.matches": "{n, plural, one {# match} other {# matches}}",
    "say.tl.tool.more_lines": "{n, plural, one {# more line} other {# more lines}} not shown",
    "say.tl.tool.more_matches": "{n, plural, one {# more match} other {# more matches}} not shown",
    "say.tl.tool.no_matches": "No matches",
    "say.tl.tool.report": "Report",
    "say.tl.tool.sources": "{n, plural, one {# source} other {# sources}}",
    "say.tl.tool.status": "Status {code}",
    "say.tl.tool.steps": "Steps",
    "say.tl.tool.task": "Task",
    "say.tl.truncated": "Output truncated",
    "say.tl.unresponsive": "The agent is not responding to stop",
    "say.tl.waiting.agents":
      "{n, plural, one {Waiting on # subagent} other {Waiting on # subagents}}",
    "say.tl.waiting.approval": "Waiting for your approval",
    "say.tl.waiting.question": "Waiting for your answer",
    "say.tl.waiting.secret": "Waiting for a secret",
    "say.tl.worked": "Worked for {time}",
    "say.tl.worked_plain": "Worked",
    "say.tl.working": "Working",
    "say.tl.working_for": "Working for {time}",
    "say.tl.wrap": "Wrap lines",
    "say.turn.stopping": "Stop requested, not yet confirmed",
    "say.usage.api_estimate": "API estimate",
    "say.usage.breakdown": "Breakdown",
    "say.usage.by.day": "Day",
    "say.usage.by.hour": "Hour",
    "say.usage.by.label": "Break down by",
    "say.usage.by.model": "Model",
    "say.usage.chart.cost_day": "Daily cost",
    "say.usage.chart.cost_hour": "Hourly cost",
    "say.usage.chart.tokens_day": "Daily tokens",
    "say.usage.chart.tokens_hour": "Hourly tokens",
    "say.usage.col.share": "Share",
    "say.usage.col.time": "Time",
    "say.usage.failed": "Usage could not be read.",
    "say.usage.kind.cacheRead": "Cache read",
    "say.usage.kind.cacheWrite": "Cache write",
    "say.usage.kind.input": "Input",
    "say.usage.kind.other": "Other",
    "say.usage.kind.output": "Output",
    "say.usage.metric.cost": "Cost",
    "say.usage.metric.label": "View",
    "say.usage.metric.limits": "Limits",
    "say.usage.metric.tokens": "Tokens",
    "say.usage.mix.cost": "Cost by type",
    "say.usage.mix.tokens": "Tokens by type",
    "say.usage.more": "{n} more",
    "say.usage.no_price": "Unpriced",
    "say.usage.none": "No activity in this window.",
    "say.usage.period.day": "Past 24h",
    "say.usage.period.label": "Period",
    "say.usage.period.month": "30 days",
    "say.usage.period.quarter": "90 days",
    "say.usage.period.week": "7 days",
    "say.usage.sum.saved": "Cache savings",
    "say.usage.threads": "{n} conversations",
    "say.usage.token_count": "{n} tokens",
    "say.usage.total": "Total",
    "say.usage.unpriced_share": "{share} of tokens unpriced",
    "why.addp.drop_browser":
      "A browser cannot tell where a dropped folder is. Type its path instead.",
    "why.addp.invalid": "This name cannot be used for a folder",
    "why.addp.limited": "The host has limited this device to its project",
    "why.addp.missing": "This folder does not exist and cannot be created here",
    "why.addp.missing_location": "This folder does not exist",
    "why.addp.name.characters": 'A name cannot contain / \\ : * ? " < > |',
    "why.addp.name.edges": "A name cannot start or end with a space, or end with a dot",
    "why.addp.name.empty": "Type a name",
    "why.addp.name.long": "This name is too long",
    "why.addp.name.reserved": "This name is reserved",
    "why.addp.no_parent": "Choose where to create it",
    "why.addp.notDirectory": "This is a file, not a folder",
    "why.addp.outdated": "The host is too old to add projects from here",
    "why.addp.outside": "This device may not use this location",
    "why.addp.private": "This folder holds the host's private data",
    "why.addp.repo_unparsed": "Type a URL, git@host:owner/repo or owner/repo",
    "why.addp.taken": "This folder is already a project",
    "why.addp.unpaired": "Pair this device first",
    "why.addp.unreadable": "This folder cannot be read",
    "why.creation.addingDisabled": "This device may not add projects",
    "why.creation.authenticationFailed": "The host's Git credentials were refused",
    "why.creation.authenticationRequired":
      "Sign in to Git on the host, or the repository does not exist",
    "why.creation.destinationOccupied": "The destination folder is not empty",
    "why.creation.existingFile": "Something with that name already exists",
    "why.creation.gitFailed": "Git reported an error",
    "why.creation.hostUnreachable": "The Git server cannot be reached",
    "why.creation.interrupted": "Setup was interrupted",
    "why.creation.invalidName": "The name cannot be used",
    "why.creation.operationLimit": "Too many projects are being set up at once",
    "why.creation.other": "Setup failed",
    "why.creation.outsideBoundary": "This device may not use that location",
    "why.creation.parentUnavailable": "The parent folder is unavailable",
    "why.creation.repositoryNotFound": "Repository not found",
    "why.creation.sourceUnavailable": "The source repository is unavailable",
    "why.creation.unsupportedSource": "This source is not supported",
    "why.creation.wait": "Wait until the project is ready",
    "why.creation.writeFailed": "Files could not be written",
    "why.exec.disabled": "disabled in settings",
    "why.exec.not_logged_in": "not signed in",
    "why.exec.unknown": "unavailable now",
    "why.model.endpoint_unreachable": "endpoint unreachable",
  },
  zh: {
    "act.addp.add": "添加 {name}",
    "act.addp.choose_folder": "选择文件夹…",
    "act.addp.clone_here": "克隆到 {name}",
    "act.addp.close": "关闭",
    "act.addp.create": "创建",
    "act.addp.create_add": "创建并添加",
    "act.addp.create_clone": "创建并克隆",
    "act.addp.next": "下一步",
    "act.addp.open": "打开 {name}",
    "act.addp.up": "上一级文件夹",
    "act.addp.use_folder": "使用 {name}",
    "act.agents.all": "还有 {n} 个子代理",
    "act.agents.answer": "去回答",
    "act.agents.back": "全部子代理",
    "act.agents.bring_back": "带回父对话",
    "act.agents.fewer": "收起",
    "act.agents.parent": "回到父对话",
    "act.agents.search": "搜索子代理",
    "act.agents.stop": "停止",
    "act.agents.stop_all": "全部停止",
    "act.ask.approve_plan": "批准计划",
    "act.ask.collapse": "收起",
    "act.ask.done": "完成",
    "act.ask.expand": "展开",
    "act.ask.next": "下一个",
    "act.ask.next_question": "下一题",
    "act.ask.previous": "上一个",
    "act.ask.remind": "到时再提醒",
    "act.ask.revise_plan": "继续修改",
    "act.ask.send_again": "再次发送",
    "act.cmd.appearance.mode": "切换浅色与深色",
    "act.cmd.conversation.archive": "归档或取消归档对话",
    "act.cmd.conversation.attention": "下一个等你处理的对话",
    "act.cmd.conversation.jump": "前往第 {n} 个对话",
    "act.cmd.conversation.jump_all": "前往第 1–9 个对话",
    "act.cmd.conversation.new": "新对话",
    "act.cmd.conversation.new_in_project": "在此项目中新建对话",
    "act.cmd.conversation.next": "下一个对话",
    "act.cmd.conversation.pin": "置顶或取消置顶对话",
    "act.cmd.conversation.previous": "上一个对话",
    "act.cmd.conversation.settle": "完成或重新打开对话",
    "act.cmd.focus.next": "下一个区域",
    "act.cmd.focus.previous": "上一个区域",
    "act.cmd.keys.open": "键盘快捷键",
    "act.cmd.list.archived": "显示或隐藏已归档的对话",
    "act.cmd.list.search": "查找对话",
    "act.cmd.navigation.back": "后退",
    "act.cmd.navigation.forward": "前进",
    "act.cmd.project.add": "添加项目…",
    "act.cmd.settings.open": "设置…",
    "act.cmd.sidebar.toggle": "显示或隐藏边栏",
    "act.cmd.tab.close": "关闭标签页",
    "act.cmd.tab.last": "前往最后一个标签页",
    "act.cmd.tab.new": "新标签页",
    "act.cmd.tab.next": "下一个标签页",
    "act.cmd.tab.previous": "上一个标签页",
    "act.cmd.tab.reopen": "重新打开关闭的标签页",
    "act.cmd.tab.select": "前往第 {n} 个标签页",
    "act.cmd.tab.select_all": "前往第 1–9 个标签页",
    "act.common.cancel": "取消",
    "act.common.copy_id": "复制标识",
    "act.common.retry": "再试一次",
    "act.common.undo": "撤销",
    "act.composer.attach": "添加图片或文件",
    "act.composer.clear": "清空上下文",
    "act.composer.detach": "移除 {name}",
    "act.composer.model": "切换模型",
    "act.composer.send": "发送",
    "act.conn.copy_details": "复制详情",
    "act.creation.dismiss": "移除",
    "act.ctx.compact": "压缩上下文",
    "act.ctxw.compact": "压缩",
    "act.desk.keep": "在后台继续运行",
    "act.desk.open": "打开 {name}",
    "act.desk.restart": "重新启动 Kraka 桌面",
    "act.desk.stop": "停下并退出",
    "act.dev.allow": "允许",
    "act.dev.connect": "连接设备",
    "act.dev.decline": "拒绝",
    "act.dev.forget": "忘记此设备",
    "act.dev.more": "{name} 的更多操作",
    "act.dev.new_invite": "新的邀请",
    "act.dev.reach.certificates": "开启 HTTPS 证书",
    "act.dev.reach.install": "安装 Tailscale",
    "act.dev.reach.sign_in": "登录 Tailscale",
    "act.dev.rename": "重命名",
    "act.dev.revoke": "撤销访问",
    "act.dev.stop_invite": "停止邀请",
    "act.exec.add": "添加执行器",
    "act.exec.add_confirm": "添加",
    "act.exec.add_variable": "添加变量",
    "act.exec.back": "返回",
    "act.exec.check_again": "再检查一次",
    "act.exec.close": "关闭",
    "act.exec.copy": "复制",
    "act.exec.forget": "移除",
    "act.exec.get": "下载",
    "act.exec.hide_account": "隐藏账号",
    "act.exec.open": "打开",
    "act.exec.remove_variable": "移除 {name}",
    "act.exec.show_account": "显示账号",
    "act.exec.sign_in": "登录",
    "act.exec.sign_in_browser": "用浏览器登录",
    "act.exec.sign_in_code": "用设备码登录",
    "act.exec.switch_account": "切换账号",
    "act.exec.turn_off": "关闭",
    "act.exec.turn_on": "开启",
    "act.fork": "从这里分叉",
    "act.frame.app_menu": "应用菜单",
    "act.frame.resize_sidebar": "调整边栏宽度",
    "act.frame.toggle_sidebar": "显示或隐藏边栏",
    "act.handoff.switch_now": "确认切换",
    "act.input.queue": "排到下一轮",
    "act.keys.add": "添加",
    "act.keys.add_for": "为“{name}”添加快捷键",
    "act.keys.by_keys": "按按键搜索",
    "act.keys.remove": "移除",
    "act.keys.replace": "替换",
    "act.keys.reset": "重置",
    "act.keys.restore_none": "恢复默认：无快捷键",
    "act.keys.restore_to": "恢复默认：{keys}",
    "act.keys.undo": "撤销重置",
    "act.list.archive": "归档",
    "act.list.clear_search": "清除搜索",
    "act.list.dismiss": "关闭",
    "act.list.new": "新对话",
    "act.list.pin": "置顶",
    "act.list.project.add": "添加项目…",
    "act.list.remove": "删除…",
    "act.list.remove_confirm": "删除",
    "act.list.rename": "重命名",
    "act.list.unarchive": "取消归档",
    "act.list.unpin": "取消置顶",
    "act.look.reset": "重置",
    "act.look.theme.confirm_remove": "删除",
    "act.look.theme.copy": "复制 CSS",
    "act.look.theme.edit": "在 tweakcn 中编辑",
    "act.look.theme.import_theme": "导入主题…",
    "act.look.theme.importing.open": "打开 tweakcn",
    "act.look.theme.importing.save": "导入并使用",
    "act.look.theme.more": "更多主题操作",
    "act.look.theme.next": "下一个主题",
    "act.look.theme.previous": "上一个主题",
    "act.look.theme.remove": "删除…",
    "act.look.theme.rename": "重命名…",
    "act.look.theme.save": "保存",
    "act.look.typography.reset_role": "恢复此角色",
    "act.look.undo": "撤销重置",
    "act.look.wallpaper.add": "添加壁纸",
    "act.look.wallpaper.clear": "清空壁纸库",
    "act.look.wallpaper.remove": "移除",
    "act.look.wallpaper.use": "使用“{name}”",
    "act.mach.add": "添加机器",
    "act.mach.approve": "批准",
    "act.mach.continue": "继续",
    "act.mach.done": "完成",
    "act.mach.more": "{name} 的更多操作",
    "act.mach.remove": "移除",
    "act.mach.rename": "重命名",
    "act.mach.update": "更新",
    "act.menu.about": "关于 {name}",
    "act.menu.actual_size": "实际大小",
    "act.menu.add_to_dictionary": "添加到词典",
    "act.menu.close.mac": "关闭窗口",
    "act.menu.close.other": "关闭窗口",
    "act.menu.copy.mac": "拷贝",
    "act.menu.copy.other": "复制",
    "act.menu.cut": "剪切",
    "act.menu.delete": "删除",
    "act.menu.dev_tools": "开发者工具",
    "act.menu.edit": "编辑",
    "act.menu.file": "文件",
    "act.menu.front": "前置全部窗口",
    "act.menu.full_screen.mac": "进入全屏幕",
    "act.menu.full_screen.other": "切换全屏",
    "act.menu.hide": "隐藏 {name}",
    "act.menu.hide_others": "隐藏其他",
    "act.menu.look_up": "查询“{words}”",
    "act.menu.minimize": "最小化",
    "act.menu.paste": "粘贴",
    "act.menu.paste_and_match_style": "粘贴并匹配样式",
    "act.menu.quit.mac": "退出 {name}",
    "act.menu.quit.other": "退出",
    "act.menu.quit.windows": "退出",
    "act.menu.redo": "重做",
    "act.menu.reload.mac": "重新载入",
    "act.menu.reload.other": "重新加载",
    "act.menu.select_all": "全选",
    "act.menu.services": "服务",
    "act.menu.show_all": "全部显示",
    "act.menu.speech": "语音",
    "act.menu.start_speaking": "开始朗读",
    "act.menu.stop_speaking": "停止朗读",
    "act.menu.undo": "撤销",
    "act.menu.view.mac": "显示",
    "act.menu.view.other": "查看",
    "act.menu.window": "窗口",
    "act.menu.zoom": "缩放",
    "act.menu.zoom_in": "放大",
    "act.menu.zoom_out": "缩小",
    "act.notify.open_settings": "打开通知设置",
    "act.notify.test": "试一下",
    "act.pair.request": "请求接入",
    "act.pair.resume": "继续",
    "act.pair.trust": "信任这台主机",
    "act.pair.use_link": "使用链接",
    "act.pairx.hide_full": "收起",
    "act.pairx.reload": "重新加载",
    "act.pairx.show_full": "显示完整",
    "act.pairx.start_over": "重新开始",
    "act.project.copy_path": "复制路径",
    "act.project.more": "{name} 的更多操作",
    "act.project.remove_confirm": "移除",
    "act.project.remove_more": "移除项目…",
    "act.project.rename_more": "重命名…",
    "act.queue.collapse": "收起排队的消息",
    "act.queue.expand": "展开排队的消息",
    "act.queue.resume": "继续",
    "act.queue.save": "保存",
    "act.recent.more": "更多…",
    "act.repo.branch": "切换分支",
    "act.repo.close_panel": "关闭面板",
    "act.repo.create_branch": "新建分支「{name}」",
    "act.repo.dismiss": "好",
    "act.repo.link": "关联",
    "act.repo.open_pull": "在浏览器打开",
    "act.repo.pull_behind": "拉取 {n} 个提交",
    "act.repo.pull_request": "开 PR",
    "act.repo.push": "推送",
    "act.repo.resize_panel": "调整面板宽度",
    "act.repo.scope": "切换查看范围",
    "act.repo.see_branch": "查看本分支的全部改动",
    "act.repo.select_file": "包含 {name}",
    "act.repo.short.commit": "提交",
    "act.repo.short.commit_push": "提交并推送",
    "act.repo.short.commit_push_pull": "提交并开 PR",
    "act.repo.short.pull_request": "开 PR",
    "act.repo.short.push": "推送",
    "act.repo.short.push_pull": "推送并开 PR",
    "act.repo.unlink": "取消关联",
    "act.repo.view_log": "查看 {name} 的日志",
    "act.set.back": "返回",
    "act.set.restore": "恢复默认",
    "act.set.restore_row": "将“{name}”恢复默认",
    "act.start.add_project": "添加项目",
    "act.start.base": "选择基础分支",
    "act.start.pick_project": "选个项目",
    "act.start.place": "选择在哪干活",
    "act.start.project": "选择项目",
    "act.start.without_project": "或者不挂项目开始",
    "act.tabs.close_after": "关闭右侧标签页",
    "act.tabs.close_others": "关闭其他标签页",
    "act.tabs.open": "在新标签页中打开",
    "act.threads.copy_link": "复制链接",
    "act.threads.earlier": "更早的",
    "act.threads.many": "{action}（{n}）",
    "act.threads.move_down": "下移",
    "act.threads.move_up": "上移",
    "act.threads.scope": "按项目筛选",
    "act.threads.settle": "完成",
    "act.threads.show_archived": "已归档的对话",
    "act.threads.snooze": "稍后处理",
    "act.threads.snooze_custom": "自定义…",
    "act.threads.snooze_hour": "1 小时后",
    "act.threads.snooze_hours": "3 小时后",
    "act.threads.snooze_tomorrow": "明天 9:00",
    "act.threads.snooze_week": "下周一 9:00",
    "act.threads.unsettle": "重新打开",
    "act.threads.wake": "立即唤醒",
    "act.tl.approve": "批准",
    "act.tl.approve_persistent": "始终允许",
    "act.tl.approve_project": "在这个项目里都允许",
    "act.tl.approve_session": "本次会话都允许",
    "act.tl.copy_message": "复制消息",
    "act.tl.decline": "拒绝",
    "act.tl.edit_from_here": "从这里编辑",
    "act.tl.edit_queued": "编辑",
    "act.tl.force_stop": "强制停止",
    "act.tl.latest": "回到最新",
    "act.tl.more_choices": "更多选项",
    "act.tl.open_thread": "打开对话",
    "act.tl.remove_queued": "移除",
    "act.tl.revert_files": "连同文件一起回退",
    "act.tl.save_secret": "安全保存",
    "act.tl.send_now": "立即发送",
    "act.tl.submit": "提交",
    "act.tl.tool.copy_command": "复制命令",
    "act.tl.tool.copy_output": "复制输出",
    "act.tl.tool.open_link": "打开 {host}",
    "act.tl.view_changes": "查看改动",
    "act.turn.interrupt": "中断这一轮",
    "enum.ConvPlace.new_worktree": "新 worktree",
    "enum.ConvPlace.primary": "主检出",
    "enum.ForgeProblem.forbidden": "这个账号没有权限",
    "enum.ForgeProblem.hostNotConfigured": "环境上还没有配置这个托管主机",
    "enum.ForgeProblem.loginExpired": "环境上的 gh 登录已过期",
    "enum.ForgeProblem.noRemote": "这个仓库没有远端",
    "enum.ForgeProblem.notLoggedIn": "环境上的 gh 还没有登录",
    "enum.ForgeProblem.notVisible": "找不到，或这个账号看不到",
    "enum.ForgeProblem.rateLimited": "托管主机在限流，稍后再试",
    "enum.ForgeProblem.rootUnavailable": "项目目录不可用",
    "enum.ForgeProblem.toolMissing": "环境上没有安装 gh 命令",
    "enum.ForgeProblem.unexpectedResponse": "托管主机的回应不符合预期",
    "enum.ForgeProblem.unreachable": "连不上托管主机",
    "enum.ForgeProblem.unsupportedRemote": "这个远端不是受支持的托管平台",
    "enum.PermissionMode.ask": "每次询问",
    "enum.PermissionMode.edits": "改文件不再询问",
    "enum.PermissionMode.open": "完全放开",
    "enum.SwitchRefusal.inputTooLarge": "对话太长，它装不下",
    "enum.SwitchRefusal.invalidState": "现在切换不了",
    "enum.SwitchRefusal.sourceUnavailable": "当前会话读不出来",
    "enum.SwitchRefusal.targetUnavailable": "这个执行者现在用不了",
    "enum.SwitchRefusal.unsupported": "它不支持这样切换",
    "err.auth.daemon_proof_invalid": "连上的服务没能证明它就是 Kraka 后台，已断开。",
    "err.auth.device_expired": "这台设备（或这个分享链接）已过期。",
    "err.auth.device_revoked": "这台设备已被吊销。要继续用，请重新配对。",
    "err.auth.peer_rejected": "连接被拒绝。",
    "err.auth.proof_invalid":
      "Kraka 没有接受这台设备的证明。本机的设备遇到这种情况是个缺陷，请报告它，不要重新登记；从别处配对来的设备需要重新配对。",
    "err.auth.restricted_constraint": "受限权限的设备不能做这件事。",
    "err.binding.executor_disabled": "这个执行者已关闭。",
    "err.binding.executor_unavailable": "这个执行者此刻打不开。",
    "err.binding.executor_unavailable/disabled": "这个执行者在设置里被停用了。",
    "err.binding.executor_unavailable/not_logged_in": "这个执行者还没有登录。",
    "err.conv.not_found": "这个对话不存在或已删除。",
    "err.conv.rewind_target_invalid": "不能回退到这一轮。",
    "err.conv.turn_active": "这个对话（或它的子代理）还有轮次在跑或在排队，请先停下或等它结束。",
    "err.daemon.busy": "Kraka 后台正忙（或数据目录正被使用）。",
    "err.daemon.not_running": "Kraka 后台没有在运行。",
    "err.daemon.unresponsive": "Kraka 后台没有响应。",
    "err.exec.duplicate_variable": "有两个变量同名",
    "err.exec.missing_secret": "请填写保密变量的值",
    "err.exec.no_endpoint": "这个执行器不使用服务地址",
    "err.exec.program_not_found": "这个路径下没有程序",
    "err.exec.reserved_variable": "这个变量由 Kraka 自己设置",
    "err.exec.round_running": "它正在运行对话，结束后再改这一项。",
    "err.exec.unknown_agent": "找不到这个代理",
    "err.exec.unknown_model": "这个执行器没有这个模型",
    "err.forge.busy": "上一次发布还在进行",
    "err.forge.forbidden": "这个账号没有权限",
    "err.forge.foreignLocator": "这个拉取请求属于别的仓库",
    "err.forge.hostNotConfigured": "环境上还没有配置这个托管主机",
    "err.forge.invalidLocator": "这不是拉取请求的链接或编号",
    "err.forge.loginExpired": "环境上的 gh 登录已过期",
    "err.forge.noRemote": "这个仓库没有远端",
    "err.forge.notLoggedIn": "环境上的 gh 还没有登录",
    "err.forge.notVisible": "找不到，或这个账号看不到",
    "err.forge.rateLimited": "托管主机在限流，稍后再试",
    "err.forge.rootUnavailable": "项目目录不可用",
    "err.forge.shared": "要从这里发布，对话需要有独立的 worktree",
    "err.forge.toolMissing": "环境上没有安装 gh 命令",
    "err.forge.unexpectedResponse": "托管主机的回应不符合预期",
    "err.forge.unreachable": "连不上托管主机",
    "err.forge.unsupportedRemote": "这个远端不是受支持的托管平台",
    "err.fs.denied": "操作系统拒绝了：沙箱或文件权限不许。",
    "err.fs.not_a_dir": "目标不是目录。",
    "err.fs.not_a_file": "目标不是普通文件。",
    "err.fs.not_found": "文件或它的目录不存在。",
    "err.fs.stale": "这个文件在别处被改过，请重读之后再改。",
    "err.generic.expired": "已经过期了。",
    "err.generic.final": "出了问题，这次没有做成。",
    "err.generic.retryable": "出了问题，正在重试。",
    "err.git.branchExists": "已有同名分支",
    "err.git.branchUnavailable": "这个分支不可用，或已在别处检出",
    "err.git.detached_head": "现在不在任何分支上。",
    "err.git.invalidRef": "这不是合法的分支名",
    "err.git.localChanges": "有未提交的改动，先提交或回退",
    "err.git.notFastForward": "分支已分叉，不能快进",
    "err.git.observationFailed": "读不到仓库状态",
    "err.git.repositoryUnavailable": "这个目录不是可用的 git 仓库",
    "err.git.upstreamUnavailable": "这个分支没有可拉取的上游",
    "err.handoff.preview_stale": "预览之后对话又有了变化，请重新预览。",
    "err.log.intervened": "情况刚刚变了，请看过现状再操作。",
    "err.mode.delegation": "代理的对话保持交给它时的模式。",
    "err.mode.executor": "这个执行器最多只允许到这里，请先在设置里提高它的上限。",
    "err.mode.grant": "这台设备不能选择这个模式。",
    "err.mode.session": "这个执行器不提供这个模式。",
    "err.pair.expired": "这次配对已过期，请重新发起。",
    "err.project.not_active": "这个项目不存在或已移除。",
    "err.project.round_running": "这个项目里还有对话在运行，请先停下。",
    "err.project.scratch_fixed": "临时项目不能重命名或移除。",
    "err.project.thread_count_changed": "对话数量有变化，请核对后重试。",
    "err.project.version_conflict": "项目在别处被更改了，请重试。",
    "err.proto.cmd_conflict": "这条命令的标识被另一条用过（客户端的缺陷），请重新操作。",
    "err.proto.cmd_outcome_unknown":
      "这次操作途中 Kraka 后台重启了，做到哪一步不明。Kraka 没有重做，请先看看现状再决定。",
    "err.proto.invalid_params": "请求的参数不对（{path}）。",
    "err.proto.unavailable": "Kraka 后台此刻不做这件事。",
    "err.proto.version_unsupported": "这个客户端与 Kraka 后台的版本不兼容，请升级{update_text}。",
    "err.queue.changed": "队列已变化，请重试",
    "err.queue.mismatch": "队列刚刚变了，已按现在的次序重画。",
    "err.queue.not_held": "队列没有停住，不需要放行。",
    "err.setting.not_settable": "这个设置要在专门的地方改。",
    "err.setting.unknown_key": "没有这个设置（启动设置只能在 daemon.toml 里改）。",
    "err.subagent.child_not_found": "没有这个名字的子代理（没建过，或已被回退脱开）。",
    "err.sync.not_subscribed": "同步的状态不一致，正在重新同步。",
    "err.tool.not_text": "这个文件不是文本。",
    "err.turn.input_invalid": "这条输入不合规定（空的，或含这个执行者不收的内容）。",
    "err.turn.not_active": "这一轮还没开始或已经结束，不用停止。",
    "err.turn.not_found": "这个对话里没有这一轮。",
    "err.turn.not_queued": "这一轮已经开始，不能撤回了；可以停止它。",
    "err.usage.query_too_large": "这次用量查询的分组太多，请缩小时间范围或少分几组。",
    "err.workspace.change_not_found": "内部状态不一致（Kraka 的缺陷）。",
    "err.workspace.cleaned": "这个 worktree 的目录已清掉，要先重建。",
    "err.workspace.not_active": "这个工作区不存在或已被移除。",
    "err.workspace.path_denied": "这个路径在拒读清单里。",
    "err.workspace.path_outside_root": "这个路径指到了工作区之外。",
    "local.client.client_too_old": "这个客户端与 Kraka 后台的版本不兼容，请更新客户端。",
    "local.client.code_reused": "这个配对码已经用过，请对方重新生成一个。",
    "local.client.connection_lost": "连接断了，这一步没有做完；连上之后再试。",
    "local.client.daemon_too_old": "Kraka 后台的版本太旧，这个客户端连不上它，请更新 Kraka。",
    "local.client.desktop.core_crash_loop": "桌面客户端的内部进程反复退出，请重新启动桌面客户端。",
    "local.client.desktop.core_unavailable":
      "桌面客户端的内部进程正在重新启动，稍后再试；刚才的命令结果不明，请核对。",
    "local.client.desktop.editor_not_found": "找不到设置的编辑器。",
    "local.client.env_changed":
      "这个位置上的 Kraka 现在是另一个环境，连接已暂停。可以为它新建一份记录，或断开。",
    "local.client.identity_changed":
      "这个环境的 Kraka 身份变了，连接已暂停。可能有人在冒充它：核实之后再信任新身份（本机），或重新配对（远程）。",
    "local.client.integrity_mismatch": "收到的文件与 Kraka 给的摘要对不上，没有保存。",
    "local.client.needs_pairing": "这台设备还没有与这个 Kraka 配对（或要重新配对）。",
    "local.client.offline": "没有连上 Kraka，发不出去。",
    "local.client.pairing_abandoned": "这次配对已放弃，请重新开始。",
    "local.client.pairing_refused": "对方没有接受这次配对。",
    "local.client.pairing_waiting": "正在等待主机批准。",
    "local.client.scope_denied": "这台设备不能看这里的内容。",
    "local.client.scope_removed": "它已经被删除了。",
    "local.client.tier_insufficient": "这台设备的权限不够做这件事。",
    "local.client.tls_mismatch": "这个地址出示的证书与记下的不同，连接已暂停。核实之后才接受它。",
    "local.generic": "出了问题（{name}）。",
    "local.threads.conflict": "这个对话在另一台设备上有了变化，请重试。",
    "local.threads.invalid": "这项变更已不适用于这个对话。",
    "local.web.catalog_changed": "连接时保存的路线变了，请再试一次。",
    "local.web.insecure_context":
      "请用 https 地址打开 Kraka：用 IP 加 http 访问，或证书不被浏览器信任时，浏览器不提供设备密钥与推送。",
    "local.web.key_unusable":
      "这个浏览器里的设备密钥用不了了，请重新配对；旧的那台设备请在全权设备上吊销。",
    "local.web.maybe_lost":
      "如果这个浏览器以前配对过，它的设备密钥可能已被浏览器清掉：旧的那台设备仍在设备列表里，请在一台全权设备上吊销它。",
    "local.web.origin_mismatch":
      "这个页面不是从这个浏览器信任的 Kraka 地址打开的。请从主机给出的地址打开 Kraka。",
    "local.web.pair_bad_code": "配对码或链接的格式不对。",
    "local.web.storage_unavailable":
      "浏览器不让本站存数据（可能是隐私模式，或存储已满），无法保存设备密钥。",
    "say.about.desktop": "桌面版",
    "say.about.os.linux": "Linux",
    "say.about.os.mac": "macOS",
    "say.about.os.other": "—",
    "say.about.os.windows": "Windows",
    "say.about.platform": "平台",
    "say.about.version": "版本",
    "say.about.web": "Web 版",
    "say.addp.adding": "正在添加 {name}…",
    "say.addp.branch": "默认分支 {name}",
    "say.addp.choosing": "请在系统对话框中选择文件夹…",
    "say.addp.creates": "将在 {base} 中创建 {folders}",
    "say.addp.crumbs": "当前位置",
    "say.addp.destination": "目标位置",
    "say.addp.empty_folder": "这里没有文件夹",
    "say.addp.filter_placeholder": "筛选文件夹",
    "say.addp.git_init": "初始化 Git 仓库",
    "say.addp.group.recent": "最近",
    "say.addp.group.sources": "来源",
    "say.addp.in_folder": "位于 {path}",
    "say.addp.is_git": "Git 仓库",
    "say.addp.is_project": "已是项目",
    "say.addp.key.back": "返回",
    "say.addp.key.complete": "补全",
    "say.addp.key.enter": "进入",
    "say.addp.key.here": "当前文件夹",
    "say.addp.key.move": "移动",
    "say.addp.key.row": "选中项",
    "say.addp.key.select": "选择",
    "say.addp.key.typed": "输入的路径",
    "say.addp.key.up": "上一级",
    "say.addp.keys": "按键",
    "say.addp.location": "位置",
    "say.addp.looking": "正在查找…",
    "say.addp.name_label": "项目名称",
    "say.addp.no_folder_match": "没有匹配的文件夹",
    "say.addp.no_match": "没有匹配项",
    "say.addp.path_label": "文件夹路径",
    "say.addp.place.home": "主文件夹",
    "say.addp.place.project": "项目",
    "say.addp.place.projects": "项目所在",
    "say.addp.place.recent": "最近使用",
    "say.addp.place.root": "磁盘",
    "say.addp.places_label": "常用位置",
    "say.addp.reading": "正在读取文件夹…",
    "say.addp.relation.contains": "包含项目 {names}",
    "say.addp.relation.inside": "位于项目 {names} 之内",
    "say.addp.repo_label": "仓库",
    "say.addp.repo_placeholder": "地址或 owner/repo",
    "say.addp.source.github": "GitHub 仓库",
    "say.addp.source.github_hint": "按 owner/repo 或从你的仓库克隆",
    "say.addp.source.local": "本地文件夹",
    "say.addp.source.local_hint": "浏览主机上的文件夹",
    "say.addp.source.new": "新项目",
    "say.addp.source.new_hint": "用一个名字新建仓库",
    "say.addp.source.url": "Git 地址",
    "say.addp.source.url_hint": "从远程地址克隆",
    "say.addp.sources_placeholder": "输入路径、Git 地址或 owner/repo",
    "say.addp.target": "文件夹 {path}",
    "say.addp.title": "添加项目",
    "say.addp.visibility.internal": "内部",
    "say.addp.visibility.private": "私有",
    "say.addp.visibility.public": "公开",
    "say.addp.yours": "你的仓库",
    "say.agents.active": "{n} 个进行中",
    "say.agents.asks": "{n} 个等你处理",
    "say.agents.asks_you": "在问你",
    "say.agents.brought": "来自子代理「{title}」：",
    "say.agents.ceiling": "权限上限：{mode}",
    "say.agents.ended": "{n} 个已结束",
    "say.agents.from": "由「{title}」派出",
    "say.agents.from_unknown": "由另一个对话派出",
    "say.agents.isolated": "独立工作树",
    "say.agents.more_ended": "更早结束的 {n} 个",
    "say.agents.more_queued": "还有 {n} 个在排队",
    "say.agents.more_replies": "更早的 {n} 条回复",
    "say.agents.native": "在本对话内运行，只能查看",
    "say.agents.no_match": "没有匹配的子代理",
    "say.agents.reply": "子代理的回复",
    "say.agents.reply_from": "子代理「{title}」的回复",
    "say.agents.title": "子代理",
    "say.agents.unfinished": "没有完成",
    "say.agents.via": "它派出的「{title}」",
    "say.agents.wants_run": "想运行",
    "say.agents.wants_secret": "需要你提供密钥",
    "say.ask.approval": "需要批准",
    "say.ask.label": "等你处理",
    "say.ask.limit": "已到用量上限",
    "say.ask.page": "{n}/{total}",
    "say.ask.plan": "计划待确认",
    "say.ask.question": "提问",
    "say.ask.resets": "{time} 重置",
    "say.ask.review": "已完成，待查看",
    "say.ask.secret": "需要密钥",
    "say.ask.uncertain_note": "执行器可能没有收到它，之后也没有任何运行。",
    "say.clock.auto": "自动",
    "say.clock.example": "时间显示为 {time}。",
    "say.clock.h12": "12 小时制",
    "say.clock.h24": "24 小时制",
    "say.clock.title": "时间格式",
    "say.composer.binding": "执行者与模型",
    "say.composer.commands": "命令",
    "say.composer.compact_hint": "要保留的内容",
    "say.composer.effort": "思考强度",
    "say.composer.effort_default": "缺省",
    "say.composer.effort_level.high": "高",
    "say.composer.effort_level.low": "低",
    "say.composer.effort_level.max": "最高",
    "say.composer.effort_level.medium": "中",
    "say.composer.effort_level.minimal": "最低",
    "say.composer.effort_level.xhigh": "超高",
    "say.composer.files": "文件",
    "say.composer.full_access_title": "要完全放开这个对话吗？",
    "say.composer.label": "消息",
    "say.composer.mode.ask": "询问",
    "say.composer.mode.edits": "自动编辑",
    "say.composer.mode.open": "全开",
    "say.composer.model": "模型",
    "say.composer.no_match": "没有匹配项",
    "say.composer.option.fast": "快速",
    "say.composer.option.thinking": "思考",
    "say.composer.placeholder": "输入消息",
    "say.composer.placeholder_new": "说说你想做什么",
    "say.composer.policy": "权限",
    "say.composer.rename_hint": "新标题",
    "say.composer.search": "搜索",
    "say.composer.stopping": "正在停止",
    "say.composer.too_long": "消息太长了，至多 1 MiB。",
    "say.conn.connected": "已连接",
    "say.conn.connecting": "正在连接 Kraka…",
    "say.conn.draining": "正在停止或升级",
    "say.conn.local": "本机",
    "say.conn.offline": "未连接",
    "say.conn.reconnecting": "连接断了，{seconds} 秒后重连。",
    "say.conn.reconnecting_now": "正在重连…",
    "say.conn.remote": "远程",
    "say.conn.safe_mode": "安全模式",
    "say.conn.start_failed": "本地环境无法启动",
    "say.conn.stopping": "正在退出",
    "say.creation.cancelled": "{name} 未完成准备",
    "say.creation.cancelled_short": "已取消",
    "say.creation.failed": "无法准备 {name}",
    "say.creation.failed_short": "失败",
    "say.creation.label": "项目准备",
    "say.creation.percent": "{n}%",
    "say.creation.stage.cloning": "正在克隆",
    "say.creation.stage.initializing": "正在初始化 Git",
    "say.creation.stage.queued": "等待开始",
    "say.creation.stage.registering": "正在添加项目",
    "say.creation.stage.validating": "正在检查",
    "say.creation.stage.verifying": "正在校验",
    "say.creation.stage.writing": "正在写入文件",
    "say.ctxw.about": "上下文约 {n}%",
    "say.ctxw.auto": "到 {at} 时自动压缩",
    "say.ctxw.compact_does": "概括之前的对话",
    "say.ctxw.tip": "已用 {used} / {window} tokens",
    "say.ctxw.tip_about": "已用 {used} / 约 {window} tokens",
    "say.ctxw.word": "上下文 {n}%",
    "say.desk.ask": "还有 {n} 个对话在运行",
    "say.desk.ask_detail":
      "{name} 退出后它们可以在后台继续运行，也可以现在停下。{name} 会记住你的选择。",
    "say.desk.running": "{n} 个对话在运行",
    "say.desk.waiting": "{n} 个在等你",
    "say.dev.check_code": "请确认另一块屏幕上显示的是同一个代码。",
    "say.dev.expired": "这个邀请已失效",
    "say.dev.expires_minutes": "{n} 分钟后失效",
    "say.dev.expires_seconds": "{n} 秒后失效",
    "say.dev.forget_body": "这个浏览器会立即失去访问权限，之后需要新的邀请才能再次连接。",
    "say.dev.forget_body_local":
      "现在无法通知 Kraka，所以在所有者移除之前它仍会列出这台设备。这个浏览器会立即失去访问权限，之后需要新的邀请才能再次连接。",
    "say.dev.forget_title": "忘记此设备？",
    "say.dev.full_access": "配对设备拥有完全访问权限",
    "say.dev.full_access_off":
      "配对设备只能查看和修改被邀请加入的项目；受邀加入整个环境的设备什么也做不了。",
    "say.dev.full_access_on": "配对设备可以像本机一样查看和修改所有项目与对话。",
    "say.dev.idle_after": "{n} 分钟后",
    "say.dev.idle_exit": "空闲时停止",
    "say.dev.idle_exit_body":
      "Kraka 在后台运行；没有打开的窗口、没有运行中的任务且 Tailscale 关闭时，过这么久就会停止。",
    "say.dev.idle_never": "从不",
    "say.dev.label": "{system} 上的 {app}",
    "say.dev.list": "设备",
    "say.dev.loopback_only": "这个地址只在这台电脑上可用",
    "say.dev.network_only": "设备需要在同一个网络中",
    "say.dev.never_seen": "尚未连接",
    "say.dev.no_address": "还没有其他设备能连上的地址",
    "say.dev.none": "还没有其他设备",
    "say.dev.online": "在线",
    "say.dev.pair_again": "需要重新配对",
    "say.dev.paired_as": "已配对为 {name}",
    "say.dev.reach": "通过 Tailscale 访问",
    "say.dev.reach.at": "发布在 {origin}",
    "say.dev.reach.off": "已关闭",
    "say.dev.reach.on": "已开启",
    "say.dev.reach.starting": "正在开启",
    "say.dev.reach.unavailable": "不可用",
    "say.dev.renews": "它的密钥会自动续期",
    "say.dev.renews_on": "它的密钥会在 {date} 前自动续期",
    "say.dev.requests": "请求",
    "say.dev.revoke_body": "它会立即断开，之后需要新的邀请才能再次连接。",
    "say.dev.revoke_title": "撤销 {name} 的访问？",
    "say.dev.scan": "用另一台设备扫码，或打开这个地址",
    "say.dev.seen": "{when}在线",
    "say.dev.tailnet_only": "设备需要在同一个 tailnet 中",
    "say.dev.this_device": "本机",
    "say.dev.unnamed": "新设备",
    "say.dev.wants": "{name} 请求连接",
    "say.exec.add.added": "已添加",
    "say.exec.add.adding": "正在添加",
    "say.exec.add.agents": "ACP 代理",
    "say.exec.add.another": "另一个账号",
    "say.exec.add.back": "返回",
    "say.exec.add.command": "自定义命令",
    "say.exec.add.command_line": "命令",
    "say.exec.add.command_needed": "填写启动代理的命令",
    "say.exec.add.crumbs": "位置",
    "say.exec.add.keys": "按键",
    "say.exec.add.name_needed": "填写名称",
    "say.exec.add.none": "没有匹配的结果",
    "say.exec.add.pick": "选择",
    "say.exec.add.search": "搜索执行器或代理",
    "say.exec.added": "手动添加",
    "say.exec.advised": "建议更新到 {version}",
    "say.exec.automatic": "自动",
    "say.exec.ceiling": "最多允许",
    "say.exec.checking": "正在检查",
    "say.exec.copied": "已复制",
    "say.exec.default_auto": "由执行器决定",
    "say.exec.default_model": "默认模型",
    "say.exec.defaults": "新对话",
    "say.exec.empty": "无",
    "say.exec.enabled": "启用",
    "say.exec.endpoint": "服务地址",
    "say.exec.forget_body": "它会从模型菜单中消失，用过它的对话会保留记录，但无法继续使用它。",
    "say.exec.forget_title": "移除 {name}？",
    "say.exec.found": "自动发现",
    "say.exec.group.absent": "未安装",
    "say.exec.group.installed": "已安装",
    "say.exec.home": "主目录",
    "say.exec.launch": "启动参数",
    "say.exec.name": "名称",
    "say.exec.next": "下一步",
    "say.exec.no_variables": "没有设置",
    "say.exec.none": "这台电脑上还没有找到执行器",
    "say.exec.none_ready": "还没有可用的执行器",
    "say.exec.secret": "保密",
    "say.exec.secret_saved": "已保存",
    "say.exec.shown": "在模型菜单中显示 {name}",
    "say.exec.signin.cancelled": "已取消登录",
    "say.exec.signin.code": "打开这个地址并输入代码",
    "say.exec.signin.done": "已登录",
    "say.exec.signin.expired": "登录已过期",
    "say.exec.signin.failed": "登录没有完成",
    "say.exec.signin.open": "打开这个地址并登录",
    "say.exec.signin.starting": "正在开始登录",
    "say.exec.signin.verifying": "正在确认登录",
    "say.exec.start_mode": "开始时",
    "say.exec.state.disabled": "已关闭",
    "say.exec.state.failing": "无法启动",
    "say.exec.state.missing": "未安装",
    "say.exec.state.ready": "就绪",
    "say.exec.state.signedOut": "未登录",
    "say.exec.state.unknown": "尚未检查",
    "say.exec.state.updateNeeded": "需要更新",
    "say.exec.step.check": "上次检查没有通过",
    "say.exec.step.enable": "它在这个环境里被关闭了",
    "say.exec.step.install": "在终端里安装",
    "say.exec.step.install_url": "安装后再检查一次",
    "say.exec.step.sign_in": "在终端里登录",
    "say.exec.step.sign_in_here": "登录后即可在这里使用",
    "say.exec.step.sign_in_owner": "只有所有者的设备能在这里登录",
    "say.exec.step.update": "在终端里更新",
    "say.exec.step.update_to": "更新到 {version} 或更新版本",
    "say.exec.still": "仍然{state}",
    "say.exec.title": "{name}{state}",
    "say.exec.toggle_unavailable": "这个 Kraka 还不能开关执行器。",
    "say.exec.usable": "可以使用",
    "say.exec.context": "{n} 上下文",
    "say.exec.default": "默认",
    "say.exec.gone": "这个执行器已经不在了",
    "say.exec.last_checked": "上次检查",
    "say.exec.model_count": "模型 {n}",
    "say.exec.models": "模型",
    "say.exec.path": "路径",
    "say.exec.program": "程序",
    "say.exec.variable_name": "变量名",
    "say.exec.variable_value": "值",
    "say.exec.variables": "环境变量",
    "say.frame.attention": "有对话在等你查看",
    "say.frame.navigation": "导航",
    "say.handoff.preparing_summary": "正在准备对话摘要…",
    "say.handoff.switch_title": "切换到 {name}？",
    "say.home.navigation_hint": "需要你处理的对话会出现在这里。",
    "say.home.nothing": "没有对话",
    "say.home.title": "对话",
    "say.input.attachment_too_large": "单个附件至多 5 MiB。",
    "say.input.outbox_confirm": "对话已有新的进展，仍要发送吗？",
    "say.keys.browser": "浏览器会自己使用 {keys}，桌面版中可以使用。",
    "say.keys.chip": "{keys}，“{name}”的快捷键。按 Enter 更改。",
    "say.keys.customized": "已修改",
    "say.keys.description":
      "选中一个快捷键并按下新的组合即可更改。修改立即生效，保存在这台设备上。",
    "say.keys.editing": "请按下新的组合键，Esc 取消。",
    "say.keys.group.conversations": "对话",
    "say.keys.group.conversations_description": "新建、查找对话，并在对话之间切换",
    "say.keys.group.general": "通用",
    "say.keys.group.general_description": "设置、前进后退与焦点",
    "say.keys.group.tabs": "标签页",
    "say.keys.group.tabs_description": "打开、关闭标签页，并在标签页之间切换",
    "say.keys.group.view": "显示",
    "say.keys.group.view_description": "边栏、列表与窗口外观",
    "say.keys.hint.appearance_mode": "不再跟随系统",
    "say.keys.hint.attention": "需要你回复，或因问题停下的对话",
    "say.keys.hint.focus_next": "在边栏、主区域和标题栏之间移动焦点",
    "say.keys.hint.focus_previous": "同上，顺序相反",
    "say.keys.hint.jump": "按列表中的顺序",
    "say.keys.hint.new_in_project": "在当前对话所在的项目中",
    "say.keys.hint.open_conversation": "作用于当前打开的对话",
    "say.keys.hint.search": "在对话列表中搜索",
    "say.keys.hint.tab_select": "按标签栏中的顺序，9 总是最后一个",
    "say.keys.jump_item": "第 {n} 个对话",
    "say.keys.no_match": "没有匹配的快捷键。",
    "say.keys.none": "无",
    "say.keys.plain.mac": "需要同时按住 ⌘、⌥ 或 ⌃，单独的按键会被当作输入。",
    "say.keys.plain.other": "需要同时按住 Ctrl 或 Alt，单独的按键会被当作输入。",
    "say.keys.press_to_search": "按下要查找的组合键",
    "say.keys.recording": "请按键…",
    "say.keys.reserved": "{keys} 用于“{what}”，不能更改。",
    "say.keys.search": "搜索快捷键",
    "say.keys.system": "{keys} 由系统保留。",
    "say.keys.tab_item": "第 {n} 个标签页",
    "say.keys.tab_last": "最后一个标签页",
    "say.keys.taken": "{keys} 已用于“{name}”，改为用于此项？",
    "say.keys.taken_by": "现在用于“{name}”",
    "say.keys.unused": "{keys} 尚未使用。",
    "say.keys.web": "浏览器会保留部分组合键，这里没有列出它们的默认值。",
    "say.lang.applies": "立即生效。",
    "say.lang.choice": "显示语言",
    "say.lang.follows_system.desktop": "按系统设置中的语言顺序选择。",
    "say.lang.follows_system.web": "按浏览器设置中的语言顺序选择。",
    "say.lang.name": "简体中文",
    "say.lang.system": "跟随系统（{name}）",
    "say.lang.system_drawn": "由系统绘制的菜单项与对话框仍使用系统语言。",
    "say.list.card.created": "创建",
    "say.list.card.executor": "执行者",
    "say.list.count": "{n} 条对话",
    "say.list.failed": "没有做成：{reason}",
    "say.list.loading": "正在加载…",
    "say.list.no_match": "没有匹配的对话",
    "say.list.phrase_pair": "{first}，{next}",
    "say.list.pinned": "置顶",
    "say.list.remove.body": "删除之后它不再出现在列表里，不能恢复。",
    "say.list.remove.title": "删除这条对话？",
    "say.list.rename_title": "对话的标题",
    "say.list.search_label": "搜索对话",
    "say.list.untitled": "未命名的对话",
    "say.look.description": "设置 Kraka 在整个应用中的外观与阅读体验。",
    "say.look.font.geist": "Geist",
    "say.look.font.geist_mono": "Geist Mono",
    "say.look.font.geist_serif": "Geist Serif",
    "say.look.font.serif": "衬线字体",
    "say.look.font.system": "系统字体",
    "say.look.font.system_mono": "系统等宽字体",
    "say.look.font.theme_mono": "主题的等宽字体",
    "say.look.font.theme_sans": "主题的无衬线字体",
    "say.look.font.theme_serif": "主题的衬线字体",
    "say.look.font_preset.geist": "Geist",
    "say.look.font_preset.reading": "衬线阅读",
    "say.look.font_preset.system": "系统字体",
    "say.look.mode.description": "跟随系统，或固定使用一种模式。",
    "say.look.mode.modes.dark": "深色",
    "say.look.mode.modes.light": "浅色",
    "say.look.mode.modes.system": "跟随系统",
    "say.look.mode.title": "颜色模式",
    "say.look.theme.accent": "强调色",
    "say.look.theme.accent_auto": "由主题决定：有自己主色的主题使用主色，其余使用系统强调色。",
    "say.look.theme.accent_system.linux": "跟随桌面环境的强调色。",
    "say.look.theme.accent_system.mac": "在“系统设置” › “外观”中更改。",
    "say.look.theme.accent_system.other": "跟随系统的强调色。",
    "say.look.theme.accent_system.windows": "在“设置” › “个性化” › “颜色”中更改。",
    "say.look.theme.accent_theme": "使用主题的主色与焦点环。",
    "say.look.theme.accents.auto": "自动",
    "say.look.theme.accents.system": "系统",
    "say.look.theme.accents.theme": "主题",
    "say.look.theme.copied": "已复制主题的 CSS。",
    "say.look.theme.copy_failed": "无法复制 CSS。",
    "say.look.theme.editing": "已在浏览器中打开 tweakcn。",
    "say.look.theme.editing_copied":
      "已在浏览器中打开 tweakcn，并复制了 CSS：在 tweakcn 的“Import”中粘贴即可。",
    "say.look.theme.groups.base": "内置",
    "say.look.theme.groups.saved": "已导入",
    "say.look.theme.groups.tweakcn": "tweakcn",
    "say.look.theme.importing.code": "主题代码",
    "say.look.theme.importing.default_name": "导入的主题",
    "say.look.theme.importing.description":
      "粘贴 tweakcn 中主题的代码：Tailwind v4 或 v3 的 CSS，或主题的 JSON。不会下载任何内容。",
    "say.look.theme.importing.full": "主题库已满（{limit} 个），请先删除一个。",
    "say.look.theme.importing.ignored": "不属于主题格式，已忽略：{names}",
    "say.look.theme.importing.invalid":
      "没有找到主题。请粘贴含 :root 与 .dark 两段的 CSS，或主题的 JSON。",
    "say.look.theme.importing.name": "名称",
    "say.look.theme.importing.no_dark": "没有找到深色的颜色：深色模式使用浅色的颜色。",
    "say.look.theme.importing.preview": "预览",
    "say.look.theme.importing.title": "导入主题",
    "say.look.theme.importing.unusable": "值无效，已改用默认值：{names}",
    "say.look.theme.name": "名称",
    "say.look.theme.no_match": "没有符合的主题。",
    "say.look.theme.remove_hint": "将从主题库中删除“{name}”。",
    "say.look.theme.remove_hint_current": "将从主题库中删除“{name}”，并改回默认主题。",
    "say.look.theme.remove_title": "删除主题？",
    "say.look.theme.rename_title": "重命名主题",
    "say.look.theme.search": "搜索主题",
    "say.look.theme.title": "主题",
    "say.look.transparency.advanced": "高级半透明设置",
    "say.look.transparency.auto_material": "会话栏与标题行透出一部分桌面，内容保持不透明。",
    "say.look.transparency.auto_wallpaper": "按壁纸上的可读性平衡。",
    "say.look.transparency.background": "窗口背景",
    "say.look.transparency.background_hints.solid": "窗口不透明，只使用主题的颜色。",
    "say.look.transparency.background_hints.translucent": "桌面透过窗口隐约可见，颜色仍跟随主题。",
    "say.look.transparency.background_hints.wallpaper": "界面后面是你的壁纸。",
    "say.look.transparency.backgrounds.solid": "纯色",
    "say.look.transparency.backgrounds.translucent": "半透明",
    "say.look.transparency.backgrounds.wallpaper": "壁纸",
    "say.look.transparency.custom": "设置每个表面透出多少。",
    "say.look.transparency.groups.floating": "浮层表面",
    "say.look.transparency.groups.window": "窗口表面",
    "say.look.transparency.inactive": "不活动时保持透明",
    "say.look.transparency.inactive_hint": "其他窗口在前面时仍保留材质。",
    "say.look.transparency.levels": "表面不透明度",
    "say.look.transparency.material": "系统材质",
    "say.look.transparency.material_hint": "系统自带的几种半透明材质，观感略有不同。",
    "say.look.transparency.material_reduced": "系统减少透明度时使用纯色。",
    "say.look.transparency.materials.acrylic": "亚克力",
    "say.look.transparency.materials.auto": "默认",
    "say.look.transparency.materials.content": "内容",
    "say.look.transparency.materials.fullscreen_ui": "全屏界面",
    "say.look.transparency.materials.header": "表头",
    "say.look.transparency.materials.hud": "HUD 窗口",
    "say.look.transparency.materials.menu": "菜单",
    "say.look.transparency.materials.mica": "云母",
    "say.look.transparency.materials.popover": "弹出框",
    "say.look.transparency.materials.selection": "选中项",
    "say.look.transparency.materials.sheet": "表单",
    "say.look.transparency.materials.sidebar": "边栏",
    "say.look.transparency.materials.solid": "纯色",
    "say.look.transparency.materials.tabbed": "云母 Alt",
    "say.look.transparency.materials.titlebar": "标题栏",
    "say.look.transparency.materials.tooltip": "工具提示",
    "say.look.transparency.materials.under_page": "页面下层",
    "say.look.transparency.materials.under_window": "窗口下层",
    "say.look.transparency.materials.window": "窗口",
    "say.look.transparency.nothing": "目前没有内容透出：请显示壁纸。",
    "say.look.transparency.nothing_material":
      "目前没有内容透出：请把窗口背景改为半透明，或显示壁纸。",
    "say.look.transparency.opaque": "系统减少透明度或增强对比度时，各表面保持不透明。",
    "say.look.transparency.sources.auto": "自动",
    "say.look.transparency.sources.custom": "自定义",
    "say.look.transparency.surfaces.blur.hint": "柔化半透明表面与菜单背后透出的内容。",
    "say.look.transparency.surfaces.blur.label": "玻璃模糊",
    "say.look.transparency.surfaces.blur.title": "玻璃模糊",
    "say.look.transparency.surfaces.content.hint": "会话与设置背后的区域。",
    "say.look.transparency.surfaces.content.label": "内容不透明度",
    "say.look.transparency.surfaces.content.title": "内容",
    "say.look.transparency.surfaces.menus.hint": "列表、菜单与确认框。",
    "say.look.transparency.surfaces.menus.label": "菜单不透明度",
    "say.look.transparency.surfaces.menus.title": "菜单与对话框",
    "say.look.transparency.surfaces.panels.hint": "内容中的分组与卡片。",
    "say.look.transparency.surfaces.panels.label": "面板不透明度",
    "say.look.transparency.surfaces.panels.title": "面板",
    "say.look.transparency.surfaces.sidebar.hint": "导航与窗口顶部。",
    "say.look.transparency.surfaces.sidebar.label": "会话栏不透明度",
    "say.look.transparency.surfaces.sidebar.title": "会话栏与标题行",
    "say.look.transparency.title": "透明度",
    "say.look.typography.advanced": "高级排版",
    "say.look.typography.code": 'const config = await load("settings.json")',
    "say.look.typography.code_font": "代码字体",
    "say.look.typography.code_font_hint": "代码、终端与技术数值。",
    "say.look.typography.content_font": "内容字体",
    "say.look.typography.content_font_hint": "消息与较长的阅读内容。",
    "say.look.typography.densities.comfortable": "舒适",
    "say.look.typography.densities.compact": "紧凑",
    "say.look.typography.density": "密度",
    "say.look.typography.density_hint": "控件与导航的间距。",
    "say.look.typography.ligatures": "代码连字",
    "say.look.typography.ligatures_hint": "合并受支持的编程符号序列。",
    "say.look.typography.line_height": "行高",
    "say.look.typography.optical_sizing": "光学尺寸",
    "say.look.typography.optical_sizing_hint": "让可变字体按字号调整字形。",
    "say.look.typography.preset": "字体预设",
    "say.look.typography.preset_hints.geist":
      "界面与内容使用 Geist，代码使用 Geist Mono。Geist 没有中文字形，中文仍使用系统字体。",
    "say.look.typography.preset_hints.reading": "内容使用衬线字体，界面与代码仍使用系统字体。",
    "say.look.typography.preset_hints.system": "界面、内容与代码都使用系统字体。",
    "say.look.typography.role": "文字角色",
    "say.look.typography.roles.code": "代码",
    "say.look.typography.roles.content_body": "内容正文",
    "say.look.typography.roles.content_small": "辅助内容",
    "say.look.typography.roles.heading": "标题",
    "say.look.typography.roles.heading_small": "小标题",
    "say.look.typography.roles.kbd": "键盘快捷键",
    "say.look.typography.roles.ui_body": "界面正文",
    "say.look.typography.roles.ui_caption": "界面说明",
    "say.look.typography.roles.ui_label": "界面标签",
    "say.look.typography.roles.ui_micro": "界面微型文字",
    "say.look.typography.roles.ui_nano": "界面极小文字",
    "say.look.typography.roles.ui_title": "界面标题",
    "say.look.typography.sample": "清晰的界面让复杂的工作也显得从容。",
    "say.look.typography.scale": "字号比例",
    "say.look.typography.scale_hint.mac":
      "按比例缩放所有文字角色，层级不变。⌘+ 与 ⌘− 缩放整个窗口。",
    "say.look.typography.scale_hint.other":
      "按比例缩放所有文字角色，层级不变。Ctrl+加号与 Ctrl+减号缩放整个窗口。",
    "say.look.typography.size": "字号",
    "say.look.typography.source": "字体来源",
    "say.look.typography.source_hint": "主题的字体、预设，或你自己的选择。",
    "say.look.typography.sources.custom": "自定义",
    "say.look.typography.sources.preset": "预设",
    "say.look.typography.sources.theme": "主题",
    "say.look.typography.theme_fonts": "这个主题使用 {sans} 与 {mono}。",
    "say.look.typography.title": "排版",
    "say.look.typography.ui_font": "界面字体",
    "say.look.typography.ui_font_hint": "导航、控件与标签。",
    "say.look.typography.weight": "字重",
    "say.look.typography.weights.400": "常规",
    "say.look.typography.weights.500": "中等",
    "say.look.typography.weights.600": "半粗",
    "say.look.wallpaper.advanced": "高级壁纸设置",
    "say.look.wallpaper.assignment": "壁纸用于",
    "say.look.wallpaper.blur": "图片模糊",
    "say.look.wallpaper.blur_hint": "柔化界面背后的细节。",
    "say.look.wallpaper.clear_hint": "将移除全部 {amount} 张图片。其他外观设置保持不变。",
    "say.look.wallpaper.clear_title": "清空壁纸库？",
    "say.look.wallpaper.drop": "松开以添加图片",
    "say.look.wallpaper.empty_hint": "把 JPG 或 PNG 图片拖到这里，或从文件夹中选择。",
    "say.look.wallpaper.empty_title": "还没有壁纸",
    "say.look.wallpaper.failed": "无法更改壁纸库。",
    "say.look.wallpaper.fit": "填充方式",
    "say.look.wallpaper.fit_hint": "图片怎样铺满窗口。",
    "say.look.wallpaper.fits.contain": "适应",
    "say.look.wallpaper.fits.cover": "填充",
    "say.look.wallpaper.fits.stretch": "拉伸",
    "say.look.wallpaper.fits.tile": "平铺",
    "say.look.wallpaper.focal": "焦点",
    "say.look.wallpaper.focal_hint": "裁剪图片时保持可见的位置。",
    "say.look.wallpaper.for_dark": "深色",
    "say.look.wallpaper.for_light": "浅色",
    "say.look.wallpaper.full": "壁纸库已满，最多 {limit} 张。",
    "say.look.wallpaper.hidden": "系统增强对比度时不显示。",
    "say.look.wallpaper.imported.added": "已添加 {added} 张壁纸。",
    "say.look.wallpaper.imported.none": "没有添加壁纸。",
    "say.look.wallpaper.imported.skipped":
      "{done}跳过了 {skipped} 个文件：重复、格式不支持或文件过大。",
    "say.look.wallpaper.in_dark": "用于深色模式",
    "say.look.wallpaper.in_light": "用于浅色模式",
    "say.look.wallpaper.opacity": "图片不透明度",
    "say.look.wallpaper.opacity_hint": "把图片与主题背景混合。",
    "say.look.wallpaper.overlay": "颜色叠加",
    "say.look.wallpaper.overlay_hint": "用主题背景或中性色为图片着色。",
    "say.look.wallpaper.overlays.dark": "深色",
    "say.look.wallpaper.overlays.light": "浅色",
    "say.look.wallpaper.overlays.none": "无",
    "say.look.wallpaper.overlays.theme": "主题背景",
    "say.look.wallpaper.point.0": "左上",
    "say.look.wallpaper.point.1": "顶部",
    "say.look.wallpaper.point.2": "右上",
    "say.look.wallpaper.point.3": "左侧",
    "say.look.wallpaper.point.4": "居中",
    "say.look.wallpaper.point.5": "右侧",
    "say.look.wallpaper.point.6": "左下",
    "say.look.wallpaper.point.7": "底部",
    "say.look.wallpaper.point.8": "右下",
    "say.look.wallpaper.remove_hint": "将从壁纸库中移除“{name}”。",
    "say.look.wallpaper.remove_title": "移除壁纸？",
    "say.look.wallpaper.same_as_light": "与浅色相同",
    "say.look.wallpaper.show": "显示壁纸",
    "say.look.wallpaper.show_hint": "隐藏图片，但保留壁纸库与指定。",
    "say.look.wallpaper.tint": "叠加强度",
    "say.look.wallpaper.tint_hint": "叠加对图片的影响程度。",
    "say.look.wallpaper.title": "壁纸",
    "say.mach.add_title": "添加机器",
    "say.mach.added": "已添加 {name}",
    "say.mach.approve_there": "在那台机器的“设置 → 设备”中批准，或运行 kraka device approve {code}",
    "say.mach.approving": "正在批准…",
    "say.mach.browser_note": "在此页面只能添加同一 Tailscale 网络中的机器。",
    "say.mach.code_here": "本机",
    "say.mach.code_there": "{host} 上",
    "say.mach.codes_differ": "两个代码不一致。请勿批准，取消后重试",
    "say.mach.compare": "确认另一台机器显示的是这个代码",
    "say.mach.compare_ssh": "仅在两个代码相同时批准",
    "say.mach.composer_offline": "{name} 已离线，正在重新连接…",
    "say.mach.composer_outdated": "{name} 需要更新",
    "say.mach.connecting": "正在连接这台机器…",
    "say.mach.link": "邀请链接",
    "say.mach.link_placeholder": "粘贴另一台机器的邀请链接",
    "say.mach.list": "机器",
    "say.mach.machine": "机器",
    "say.mach.missing_title": "这台机器尚未添加",
    "say.mach.name": "在本机显示的名称",
    "say.mach.offline_word": "离线",
    "say.mach.pick_title": "添加到哪台机器？",
    "say.mach.problem.declined": "另一台机器拒绝了请求",
    "say.mach.problem.expired": "邀请已过期或已被使用",
    "say.mach.problem.hostKey": "尚未识别这台主机的密钥，请先在终端中连接一次进行核对",
    "say.mach.problem.hostKeyChanged": "这台主机的密钥已变化，请先在终端中核实后再连接",
    "say.mach.problem.install": "请先在那台机器上安装 Kraka",
    "say.mach.problem.known": "这台机器已经添加过了",
    "say.mach.problem.login": "SSH 需要密码或验证码，请设置基于密钥的登录",
    "say.mach.problem.malformed": "这不是邀请链接",
    "say.mach.problem.mismatch": "该地址上的机器与邀请中的不一致",
    "say.mach.problem.notSecure": "只能添加 https 邀请链接",
    "say.mach.problem.other": "无法添加这台机器",
    "say.mach.problem.otherNetwork": "那台机器不在同一 Tailscale 网络中",
    "say.mach.problem.outdated": "那台机器需要更新",
    "say.mach.problem.pageNotLinkable": "此页面无法添加机器，请通过 Tailscale 打开",
    "say.mach.problem.ssh": "SSH 无法连接",
    "say.mach.problem.unavailable": "此处暂不支持添加机器",
    "say.mach.problem.unreachable": "无法连接到这台机器",
    "say.mach.reach.address": "位于 {host}",
    "say.mach.reach.page": "提供此页面",
    "say.mach.reach.ssh": "经 SSH 连接 {host}",
    "say.mach.reach.this": "在这台电脑上",
    "say.mach.reading_code": "正在读取那台机器上的代码…",
    "say.mach.remove_body": "它的项目和对话将从此窗口中移除，机器上的内容不会被删除。",
    "say.mach.remove_title": "移除 {name}？",
    "say.mach.ssh.checking": "正在检查这台机器…",
    "say.mach.ssh.forwarding": "正在打开 SSH 隧道…",
    "say.mach.ssh.installing": "正在把 Kraka 复制到这台机器…",
    "say.mach.ssh.inviting": "正在那台机器上创建邀请…",
    "say.mach.ssh.starting": "正在那台机器上启动 Kraka…",
    "say.mach.ssh_host": "SSH 主机",
    "say.mach.ssh_placeholder": "SSH 配置中的主机，或 user@host:port",
    "say.mach.status.connecting": "正在连接",
    "say.mach.status.offline": "离线",
    "say.mach.status.online": "在线",
    "say.mach.status.outdated": "需要更新",
    "say.mach.status.reconnecting": "正在重新连接",
    "say.mach.status.unpaired": "未配对",
    "say.mach.this_computer": "本机",
    "say.mach.waiting": "等待另一台机器批准",
    "say.mach.way_link": "邀请",
    "say.mach.way_ssh": "通过 SSH",
    "say.notify.blocked": "系统没有允许 Kraka 显示横幅，请在系统的通知设置中允许。",
    "say.notify.choice": "对话提醒",
    "say.notify.denied": "此页面的通知已被阻止。请在浏览器的网站设置中允许，或选择仅声音。",
    "say.notify.hint": "对话需要你回复、完成或失败时提醒。",
    "say.notify.mode.banner": "横幅",
    "say.notify.mode.both": "横幅和声音",
    "say.notify.mode.off": "关闭",
    "say.notify.mode.sound": "仅声音",
    "say.notify.test_body": "提醒会是这个样子。",
    "say.notify.title": "通知",
    "say.notify.unsupported": "这里无法使用通知，仍可选择仅声音。",
    "say.pair.web.environment": "环境",
    "say.pair.web.key": "身份密钥",
    "say.pair.web.link": "配对链接",
    "say.pair.web.no_invite": "打开主机给出的配对链接，或者把它粘贴到这里。",
    "say.pair.web.step.approve": "在主机上批准",
    "say.pair.web.step.identify": "确认主机",
    "say.pair.web.step.request": "请求接入",
    "say.pair.web.stopped": "配对已暂停。准备好在主机上批准时再继续。",
    "say.pairx.code": "请确认另一块屏幕上显示的是这个代码",
    "say.pairx.environment": "环境 {id}",
    "say.pairx.name": "为此设备命名",
    "say.pairx.title": "连接到 Kraka",
    "say.pairx.trouble.declined": "所有者拒绝了这台设备",
    "say.pairx.trouble.expired": "邀请已失效",
    "say.pairx.trouble.identityChanged": "环境的身份已改变",
    "say.pairx.trouble.keyExpired": "这台设备的密钥已过期。粘贴新的邀请即可重新配对。",
    "say.pairx.trouble.offline": "无法连接到 Kraka",
    "say.pairx.trouble.outdated": "这个环境的版本太旧，无法配合这个页面",
    "say.pairx.trouble.reconnecting": "正在重新连接",
    "say.pairx.trouble.revoked": "所有者移除了这台设备。粘贴新的邀请即可重新配对。",
    "say.pairx.trouble.unknownDevice": "Kraka 已不再认识这台设备。粘贴新的邀请即可重新配对。",
    "say.pairx.waiting": "等待所有者允许",
    "say.policy.full_access_warn":
      "完全放开：不起沙箱、不询问；受保护的路径不起作用，要询问的命令规则变成拒绝。",
    "say.power.keep_awake": "工作时保持唤醒",
    "say.power.keep_awake_hint":
      "有对话在运行且 Kraka 打开时，电脑不会进入睡眠。合上笔记本仍会睡眠。",
    "say.power.title": "电源",
    "say.project.none": "未挂项目",
    "say.project.remove_body": "这个项目里的 {n} 条对话将被删除。磁盘上的文件不受影响。",
    "say.project.remove_counting": "正在统计将被删除的对话…",
    "say.project.remove_title": "移除 {name}？",
    "say.project.rename_hint": "留空则使用文件夹名称",
    "say.queue.count": "排队 {n}",
    "say.queue.paused": "已暂停",
    "say.quota.balance": "余额",
    "say.quota.failed": "读取失败",
    "say.quota.left": "{span}：剩 {percent}%",
    "say.quota.none": "没有账号报告额度",
    "say.quota.refresh": "刷新",
    "say.quota.remaining": "剩余额度",
    "say.quota.resets": "{when} 重置",
    "say.quota.scoped": "{scope} {span}",
    "say.quota.span.days": "{n} 天",
    "say.quota.span.fiveHour": "5 小时",
    "say.quota.span.hours": "{n} 小时",
    "say.quota.span.monthly": "本月",
    "say.quota.span.other": "额度",
    "say.quota.span.weekly": "本周",
    "say.quota.unknown": "{span}：未知",
    "say.quota.unlimited": "不限",
    "say.quota.unread": "尚未读取",
    "say.quota.unsupported": "{names} 不报告额度。",
    "say.quota.updated": "更新于 {when}",
    "say.recent.title": "最近的文件夹",
    "say.repo.ahead": "{n} 个待推送",
    "say.repo.barrier.detached": "当前不在任何分支上，切到一个分支后才能提交。",
    "say.repo.barrier.none": "这个目录不是 git 仓库。",
    "say.repo.barrier.shared": "这个对话在主检出上工作，要从这里提交需要独立的 worktree。",
    "say.repo.base_search": "搜索分支",
    "say.repo.branch_busy": "回复结束后才能切换分支",
    "say.repo.branch_elsewhere": "在其他 worktree",
    "say.repo.branch_search": "搜索或新建分支",
    "say.repo.check.failed": "未通过",
    "say.repo.check.other": "已结束",
    "say.repo.check.passed": "通过",
    "say.repo.check.pending": "进行中",
    "say.repo.check.waiting": "等待批准",
    "say.repo.checks": "检查",
    "say.repo.checks_partial": "部分检查读不到",
    "say.repo.comments": "{n} 条评论",
    "say.repo.detached": "游离于 {tip}",
    "say.repo.files": "{n} 个文件",
    "say.repo.heading.branch": "本分支的改动",
    "say.repo.heading.round": "最近一轮的改动",
    "say.repo.heading.working": "未提交的改动",
    "say.repo.link_placeholder": "粘贴拉取请求的链接或编号",
    "say.repo.message": "提交说明",
    "say.repo.no_branches": "没有匹配的分支",
    "say.repo.no_pulls": "这个对话还没有关联拉取请求",
    "say.repo.none": "没有",
    "say.repo.panel": "仓库",
    "say.repo.pr_title": "拉取请求标题",
    "say.repo.publish_failed": "发布失败",
    "say.repo.pull.closed": "已关闭",
    "say.repo.pull.draft": "草稿",
    "say.repo.pull.merged": "已合并",
    "say.repo.pull.open": "已打开",
    "say.repo.pull.unknown": "状态未知",
    "say.repo.selected": "已选 {n}/{total}",
    "say.repo.signal.behind": "落后 {n}",
    "say.repo.signal.dirty": "{n} 处改动",
    "say.repo.signal.publishing": "发布中",
    "say.repo.step.branch": "分支",
    "say.repo.step.commit": "提交",
    "say.repo.step.pull": "拉取请求",
    "say.repo.step.push": "推送",
    "say.repo.step_state.done": "完成",
    "say.repo.step_state.failed": "失败",
    "say.repo.step_state.noChanges": "没有可提交的改动",
    "say.repo.step_state.running": "进行中",
    "say.repo.step_state.verifying": "核对中",
    "say.repo.step_state.waiting": "等待",
    "say.repo.tab.changes": "改动",
    "say.repo.tab.pulls": "拉取请求",
    "say.repo.truncated": "部分改动没有显示",
    "say.repo.verdict.failed": "检查未通过",
    "say.repo.verdict.other": "检查已结束",
    "say.repo.verdict.passed": "检查通过",
    "say.repo.verdict.pending": "检查进行中",
    "say.repo.verdict.waiting": "等待批准",
    "say.repo.watch": "检查结束时叫醒代理",
    "say.sample.add_rate_limiting_to_the_gateway": "给网关加限流",
    "say.sample.bump_dependencies": "升级依赖",
    "say.sample.child_approval": "运行鉴权测试套件",
    "say.sample.child_review": "检查鉴权中间件里的时间差异",
    "say.sample.child_tests": "给令牌比较补测试",
    "say.sample.convert_these_pngs_to_webp": "把这些 PNG 转成 WebP",
    "say.sample.design_the_conversation_sidebar": "设计对话侧栏",
    "say.sample.draft_the_release_notes": "起草发布说明",
    "say.sample.explain_the_retry_budget": "解释重试预算",
    "say.sample.failure_overloaded": "服务商过载了。",
    "say.sample.fix_reconnect_after_sleep": "修复睡眠后的重连",
    "say.sample.migrate_the_settings_store": "迁移设置的存储",
    "say.sample.onboarding_walkthrough": "入门讲解",
    "say.sample.outline_the_migration_guide": "列迁移指南的提纲",
    "say.sample.plan_body":
      "## 计划\n\n1. 一起升级 `tokio` 和 `hyper`，它们按同一节奏发版。\n2. 跑完整测试，修掉挂的地方。\n3. 更新锁文件，并在变更日志里记一笔。\n\n第 2 步通过之前，不动 `Cargo.toml` 和 `Cargo.lock` 以外的文件。",
    "say.sample.plan_change": "让退避计算饱和",
    "say.sample.plan_read": "读重连路径",
    "say.sample.plan_title": "分三步升级依赖",
    "say.sample.plan_verify": "跑重连测试",
    "say.sample.port_the_scheduler_tests": "移植调度器的测试",
    "say.sample.refactor_the_row_projection": "重构行的投影",
    "say.sample.regex_for_log_timestamps": "匹配日志时间戳的正则",
    "say.sample.review_the_auth_middleware": "评审鉴权中间件",
    "say.sample.script_approval_command": "运行一条要访问网络的命令",
    "say.sample.script_approval_intro": "迁移要用到 schema 工具，还要写工作区之外的一个位置。",
    "say.sample.script_checks_bench": "基准测试",
    "say.sample.script_checks_header": "检查",
    "say.sample.script_checks_lint": "代码检查",
    "say.sample.script_checks_tests": "单元测试",
    "say.sample.script_checks_text": "汇报之前要跑哪些检查？",
    "say.sample.script_cold_description": "页缓存里什么都没有",
    "say.sample.script_cold_label": "冷启动",
    "say.sample.script_limiter_prompt":
      "限流器在停顿之后放行的请求比配置的少。修好它并加一个测试。",
    "say.sample.script_limiter_reason":
      "失败的断言是 9 对 10：停顿之后少一个令牌。`as_secs()` 会截断，1.9 秒只算一秒的量。令牌要按小数累计。",
    "say.sample.script_limiter_result":
      "补充令牌时截成了整秒，所以停 ==1.9 秒== 只得到 ==1 秒== 的令牌。\n\n{limiter}\n\n令牌现在按 tokens~n+1~ = min(tokens~n~ + 用时 × 速率, burst) 累计。我加了 `refills_fractions`：停 1.5 个间隔，期望恰好得到 1.5 个间隔的令牌。",
    "say.sample.script_migration_prompt": "把设置的存储换成带版本号的格式，旧文件要还能读。",
    "say.sample.script_migration_result":
      "存储现在会写入 `version` 字段，并在读取时迁移：\n\n{settings}\n\n有两种情况决定一个文件的去向：\n\n没有版本号的文件\n: 按版本 0 处理，所以现有的文件都还能加载。\n\n来自更新构建的文件\n: 不会被改写，只会报告出来。\n\n::: details 每一步是什么\n每一步都是从上一个版本到下一个版本的纯函数。新加的九个测试让每一步都在一份样例文件上跑一遍，再逐字段比对结果，所以漏掉一个字段的步骤会在那个字段丢掉之前先失败。\n:::\n\n> [!NOTE]\n> 在下一次写入之前，磁盘上的文件不会被迁移。只打开应用的用户，旧文件保持原样。",
    "say.sample.script_question_header": "目标",
    "say.sample.script_question_text": "要针对哪一种启动来优化？",
    "say.sample.script_reconnect_intro": "我先看重连的路径，以及覆盖唤醒场景的那个测试。",
    "say.sample.script_reconnect_prompt":
      "笔记本唤醒之后，客户端一直停在“正在重连”。查一下原因并修好。",
    "say.sample.script_reconnect_reason":
      "现象是休眠之后重连循环一直不成功。可能的原因：旧的套接字没有关掉，退避时间在休眠期间无限增长，或者游标已经不被 daemon 接受。先读重连的代码，不要猜。",
    "say.sample.script_reconnect_result":
      "## 问题在哪\n\n退避计时用的是墙上时钟。机器休眠时时钟向前跳了，下一次的等待按几个小时的间隔来算，**每次**都被钳到上限，循环里再也没有一次短的尝试。间隔本身每次翻倍（250 毫秒 × 2^n^，上限 30 秒）并没错——前提是序列从第一次尝试开始。\n\n## 修法\n\n`resume` 现在在唤醒时新建退避，只对暂时性的错误继续等：\n\n{reconnect}\n\n改了三处：\n\n1. 退避在 `resume` 里创建，所以唤醒之后总是从 250 毫秒开始。\n2. 要不要重试由 `is_transient` 决定。被吊销的设备不会再无限重试。\n3. 游标由调用方传入，已确认的命令不会被重放。\n\n唤醒现在只花一个 RTT，而不是一整个退避窗口。[^wake] `tests/reconnect.rs` 里的六个测试全部通过，包括 `wakes_after_sleep`。\n\n*[RTT]: 往返时延\n[^wake]: 这个测试把运行时挂起两秒，然后断言第一次重试在 250 毫秒之后到达，而不是等到 30 秒的上限。",
    "say.sample.script_retry_prompt": "连接池配置里的 `retry_budget` 是做什么的？",
    "say.sample.script_retry_result":
      "它把重试的数量限制为最近十秒内成功请求的一个比例。`retry_budget = 0.2` 时，每五次成功最多发一次重试，这样出故障的上游不会被打上平时几倍的负载。它不限制请求的*第一次*尝试。",
    "say.sample.script_sidebar_prompt":
      "写一份说明：对话列表怎样决定一行显示哪种状态，带上做决定的代码。",
    "say.sample.script_sidebar_reason":
      "规则在 `signalOf` 里。我应该先读它和它的测试，再用代码说明优先次序，不凭记忆转述。",
    "say.sample.script_sidebar_result":
      "# 一条对话在列表里的位置\n\n控制平面记录义务，侧栏把它们画出来。一条对话只出现在一个地方。\n\n## 四个位置\n\n| 位置 | 何时 |\n|---|---|\n| 置顶 | 人钉住了它 |\n| 等你决定 | 审批或提问在等，队列停住，或者 turn 失败、被重启打断 |\n| 正在运转 | 守护进程自己在干活：运行中的 turn、排队的输入、后台 job 或定时器 |\n| 已交还 | 谁都不欠；按项目分组 |\n\n已归档的对话在底部的单独货架里。\n\n## 规则\n\n{signalRule}\n\n这个 `switch` 没有 `default`。新加一个状态，不说明它欠什么就编译不过。\n\n## 优先次序\n\n{signalOrder}\n\n子代理欠下的东西会升到委派它的那条对话上：子代理发问，父对话就进入**等你决定**。\n\n## 一行显示什么\n\n一行用图标和文字说出状态，标题的墨色仍然表达信号：`busy`、`asks` 或 `error`。\n\n{titleExample}\n\n生命周期分区里的行写出项目名，项目分组里的行写出分支。执行者在卡片上。\n\n## 验证\n\n{testCommand}\n\n{signalTest}",
    "say.sample.script_startup_prompt": "冷启动为什么慢？先测量，再动手。",
    "say.sample.script_startup_result":
      "大部分时间花在打开存储上。一次跟踪不算测量，所以我跑了十次取中位数 :bar_chart:\n\n| 阶段 | 之前 | 之后 | 变化 |\n|---|---:|---:|---:|\n| 进程启动 | 38 ms | 36 ms | −5% |\n| 打开存储 | 412 ms | 97 ms | −76% |\n| 第一份快照 | 151 ms | 148 ms | −2% |\n| 首次绘制 | 64 ms | 61 ms | −5% |\n\n### 时间花在哪\n\n存储每次打开都会跑 `PRAGMA integrity_check`。这个检查要读整个文件，所以历史越长越慢。\n\n### 我改了什么\n\n- 这个检查现在只在上一次没有正常退出时才跑，也就是上一个实例没写下关闭标记的时候。\n- 每次打开仍然会跑较快的 `PRAGMA quick_check`，在这台机器上大约 3 毫秒。\n\n### 我没改什么\n\n下一项是第一份快照，但它在预算之内（`< 200 ms`），所以没动。预算是怎么定的见[启动说明](https://example.com/docs/startup)。\n\n::: warning 还没检查什么\n`quick_check` 不看索引。daemon 正在写入时拷出来的文件可以通过它，却仍然在查询时失败，所以异常退出后的完整检查留着。\n:::",
    "say.sample.script_warm_description": "第二次及之后的启动",
    "say.sample.script_warm_label": "热启动",
    "say.sample.spike_a_sqlite_replica": "试验：SQLite 副本",
    "say.sample.split_the_build_into_stages": "把构建拆成几个阶段",
    "say.sample.summarize_the_week_s_notes": "汇总这一周的笔记",
    "say.sample.bump_the_parser": "把解析器升级到 4.2",
    "say.sample.trace_the_slow_health_check": "追查变慢的健康检查",
    "say.sample.tune_the_connection_pool": "调连接池",
    "say.sample.why_is_the_cold_start_slow": "冷启动为什么慢？",
    "say.set.devices": "能够连接到这个环境的浏览器和电脑。",
    "say.set.general": "适用于整个 Kraka 的设置。",
    "say.set.machines": "此窗口连接的 Kraka 主机。",
    "say.set.page.about": "关于",
    "say.set.page.appearance": "外观",
    "say.set.page.devices": "设备",
    "say.set.page.executors": "执行器",
    "say.set.page.general": "通用",
    "say.set.page.keys": "快捷键",
    "say.set.page.machines": "机器",
    "say.set.page.usage": "用量",
    "say.set.quit": "退出时仍有对话在运行",
    "say.set.quit.ask": "询问",
    "say.set.quit.keep": "让它们继续运行",
    "say.set.quit.stop": "停下它们",
    "say.set.region": "语言与时间",
    "say.set.save_error": "无法保存更改，请重试。",
    "say.set.title": "设置",
    "say.start.base": "基于 {name}",
    "say.start.build_in": "想在 {project} 里做点什么？",
    "say.start.need_executor": "先选择执行者",
    "say.start.need_model": "先选择模型",
    "say.start.need_project": "先选择项目",
    "say.start.new_worktree_hint": "从主检出新开一个分支，和别的对话互不干扰",
    "say.start.pick_executor": "选择执行者",
    "say.start.setting_up": "正在准备 {project}",
    "say.start.work_on": "想做点什么？",
    "say.switch.carried": "{n} 条消息会以摘要带过去",
    "say.switch.coverage_unknown": "部分更早的历史可能带不过去",
    "say.switch.next_turn": "下一轮开始生效",
    "say.switch.partial": "更早的 {n} 条消息带不过去",
    "say.switch.resume": "接着它之前的会话继续",
    "say.switch.window": "摘要约 {used} token，它的上下文窗口是 {window}",
    "say.tabs.label": "标签页",
    "say.threads.archived": "已归档",
    "say.threads.archived_empty": "没有已归档的对话",
    "say.threads.card.branch": "分支",
    "say.threads.card.project": "项目",
    "say.threads.clear": "没有等你处理的",
    "say.threads.clear_working": "还有 {n} 个在工作，需要你或做完时会回到这里。",
    "say.threads.partial": "还有环境没有答复，结果可能不全。",
    "say.threads.reason.busy": "工作中或等待审批时不能稍后处理",
    "say.threads.reason.outdated": "这个环境需要更新才能做这项操作",
    "say.threads.reason.permission": "需要在这个对话里发送的权限",
    "say.threads.scope_all": "全部项目",
    "say.threads.settled": "已完成",
    "say.threads.settled_at": "{time} 完成",
    "say.threads.snooze_body": "遇到审批、新问题、运行失败，或你发消息、作答时，会提前回来。",
    "say.threads.snooze_past": "请选一个将来的时间",
    "say.threads.snooze_title": "稍后处理到",
    "say.threads.snoozed": "稍后处理",
    "say.threads.state.answer": "等你回答",
    "say.threads.state.approval": "等你审批",
    "say.threads.state.check": "已完成，等你查看",
    "say.threads.state.failure": "这一轮失败了",
    "say.threads.state.plan": "计划已就绪，等你查看",
    "say.threads.state.preparation": "准备中",
    "say.threads.state.quota": "到达用量上限而停下",
    "say.threads.state.ready": "就绪",
    "say.threads.state.unknown": "状态不明，需要查看",
    "say.threads.state.wait": "在等它之后会接着做的工作",
    "say.threads.state.work": "工作中",
    "say.threads.todos": "{n} 个待处理的请求",
    "say.threads.undone.archive": "已归档",
    "say.threads.undone.settle": "已完成",
    "say.threads.undone.snooze": "已稍后处理",
    "say.threads.until": "{time} 唤醒",
    "say.threads.working": "工作中",
    "say.time.at": "{at, time}",
    "say.time.days": "{n}d",
    "say.time.hours": "{n}h",
    "say.time.minutes": "{n}m",
    "say.time.now": "刚刚",
    "say.tl.answer_placeholder": "输入你的回答",
    "say.tl.arguments": "参数",
    "say.tl.attachment": "{name} · {size}",
    "say.tl.callout.caution": "注意",
    "say.tl.callout.danger": "危险",
    "say.tl.callout.details": "详情",
    "say.tl.callout.important": "重要",
    "say.tl.callout.info": "信息",
    "say.tl.callout.note": "备注",
    "say.tl.callout.tip": "提示",
    "say.tl.callout.warning": "警告",
    "say.tl.changed_files": "改了 {n} 个文件",
    "say.tl.child.cancelled": "已停止",
    "say.tl.child.completed": "已完成",
    "say.tl.child.failed": "失败",
    "say.tl.child.queued": "排队中",
    "say.tl.child.waiting": "等你批准",
    "say.tl.child.working": "工作中",
    "say.tl.code": "代码",
    "say.tl.copied": "已复制",
    "say.tl.copy": "复制",
    "say.tl.did.agent": "派出子任务",
    "say.tl.did.command": "运行",
    "say.tl.did.edit": "编辑",
    "say.tl.did.fetch": "获取",
    "say.tl.did.other": "使用",
    "say.tl.did.plan": "更新计划",
    "say.tl.did.read": "读取",
    "say.tl.did.search": "搜索",
    "say.tl.did.web_search": "搜索网页",
    "say.tl.diff_unavailable": "无法取得改动",
    "say.tl.doing.agent": "正在派出子任务",
    "say.tl.doing.command": "正在运行",
    "say.tl.doing.edit": "正在编辑",
    "say.tl.doing.fetch": "正在获取",
    "say.tl.doing.other": "正在使用",
    "say.tl.doing.plan": "正在更新计划",
    "say.tl.doing.read": "正在读取",
    "say.tl.doing.search": "正在搜索",
    "say.tl.doing.web_search": "正在搜索网页",
    "say.tl.empty": "这里还没有内容。",
    "say.tl.empty_response": "没有回复内容",
    "say.tl.end.failed": "失败了",
    "say.tl.end.interrupted": "被中断了",
    "say.tl.end.limit": "已到用量上限",
    "say.tl.end.lost": "与代理失去了联系",
    "say.tl.end.superseded": "已被新的尝试取代",
    "say.tl.end.uncertain": "未能确认已送达",
    "say.tl.end.undelivered": "没有送达",
    "say.tl.exit_code": "退出码 {code}",
    "say.tl.failed_count": "{n} 个失败",
    "say.tl.fresh": "新会话",
    "say.tl.image": "图片",
    "say.tl.image_blocked": "没有加载图片：{url}",
    "say.tl.label": "对话",
    "say.tl.link_blocked": "这个链接打不开：{url}",
    "say.tl.loading": "正在加载…",
    "say.tl.loading_older": "正在加载更早的轮次…",
    "say.tl.mark.cleared": "已清空上下文",
    "say.tl.mark.compact_failed": "压缩上下文失败",
    "say.tl.mark.compacted": "已压缩上下文",
    "say.tl.mark.compacting": "正在压缩上下文",
    "say.tl.mark.forked": "从另一个对话分叉而来",
    "say.tl.mark.switched": "已切换到 {name}",
    "say.tl.milliseconds": "{n} 毫秒",
    "say.tl.minutes_seconds": "{m} 分 {s} 秒",
    "say.tl.more_work": "另外 {n} 项",
    "say.tl.no_output": "没有输出",
    "say.tl.note_back": "回到第 {n} 处引用",
    "say.tl.note_ref": "脚注 {n}",
    "say.tl.notes": "脚注",
    "say.tl.output": "输出",
    "say.tl.plan_progress": "任务 {done}/{total}",
    "say.tl.queued": "排队中",
    "say.tl.request.answered": "已回答",
    "say.tl.request.approved": "已批准",
    "say.tl.request.command": "运行命令",
    "say.tl.request.declined": "已拒绝",
    "say.tl.request.expired": "已不需要",
    "say.tl.request.file": "修改文件",
    "say.tl.request.other": "使用工具",
    "say.tl.request.secret": "代理需要一个密钥",
    "say.tl.request.secret_saved": "已安全保存",
    "say.tl.revert_body": "这一轮对话会被移除，消息回到输入框。",
    "say.tl.revert_files_hint": "这之后对文件的改动也会被撤销",
    "say.tl.revert_title": "从这里编辑？",
    "say.tl.revert_turns": "这一轮和之后的 {n} 轮对话会被移除，消息回到输入框。",
    "say.tl.rewound_turns": "已回退的 {n} 轮",
    "say.tl.seconds": "{n} 秒",
    "say.tl.sending": "发送中",
    "say.tl.show_less": "收起",
    "say.tl.show_more": "展开全文",
    "say.tl.steer": "引导",
    "say.tl.steer_pending": "引导 · 等待读取",
    "say.tl.stopped_after": "你在 {time} 后停止了",
    "say.tl.stopped_plain": "你停止了这次回复",
    "say.tl.subagents": "{n} 个子代理",
    "say.tl.sum.agent": "派出 {n} 个子代理",
    "say.tl.sum.command": "运行 {n} 条命令",
    "say.tl.sum.edit": "改动 {n} 处",
    "say.tl.sum.fetch": "获取 {n} 个网页",
    "say.tl.sum.other": "使用 {n} 个工具",
    "say.tl.sum.plan": "更新计划",
    "say.tl.sum.read": "读取 {n} 个文件",
    "say.tl.sum.search": "搜索 {n} 次",
    "say.tl.sum.thought": "思考",
    "say.tl.sum.web_search": "搜索网页 {n} 次",
    "say.tl.thinking": "正在思考",
    "say.tl.thought": "思考",
    "say.tl.tokens": "{n} 个 token",
    "say.tl.tool.asked": "提问",
    "say.tl.tool.background": "后台运行",
    "say.tl.tool.created": "新建",
    "say.tl.tool.empty_file": "文件是空的",
    "say.tl.tool.errors": "错误输出",
    "say.tl.tool.files": "{n} 个文件",
    "say.tl.tool.lines": "第 {first}–{last} 行",
    "say.tl.tool.lines_from": "从第 {first} 行起",
    "say.tl.tool.matches": "{n} 处匹配",
    "say.tl.tool.more_lines": "还有 {n} 行未显示",
    "say.tl.tool.more_matches": "还有 {n} 处未显示",
    "say.tl.tool.no_matches": "没有匹配",
    "say.tl.tool.report": "报告",
    "say.tl.tool.sources": "{n} 个来源",
    "say.tl.tool.status": "状态 {code}",
    "say.tl.tool.steps": "过程",
    "say.tl.tool.task": "任务",
    "say.tl.truncated": "输出已截断",
    "say.tl.unresponsive": "代理没有响应停止",
    "say.tl.waiting.agents": "在等 {n} 个子代理",
    "say.tl.waiting.approval": "在等你批准",
    "say.tl.waiting.question": "在等你回答",
    "say.tl.waiting.secret": "在等你提供密钥",
    "say.tl.worked": "工作了 {time}",
    "say.tl.worked_plain": "已完成工作",
    "say.tl.working": "工作中",
    "say.tl.working_for": "已工作 {time}",
    "say.tl.wrap": "自动换行",
    "say.turn.stopping": "已要求停下，尚未确认",
    "say.usage.api_estimate": "按 API 价格估算",
    "say.usage.breakdown": "明细",
    "say.usage.by.day": "按天",
    "say.usage.by.hour": "按小时",
    "say.usage.by.label": "拆分方式",
    "say.usage.by.model": "模型",
    "say.usage.chart.cost_day": "每日费用",
    "say.usage.chart.cost_hour": "每小时费用",
    "say.usage.chart.tokens_day": "每日 Token",
    "say.usage.chart.tokens_hour": "每小时 Token",
    "say.usage.col.share": "占比",
    "say.usage.col.time": "时间",
    "say.usage.failed": "用量读取失败。",
    "say.usage.kind.cacheRead": "缓存读取",
    "say.usage.kind.cacheWrite": "缓存写入",
    "say.usage.kind.input": "输入",
    "say.usage.kind.other": "其他",
    "say.usage.kind.output": "输出",
    "say.usage.metric.cost": "费用",
    "say.usage.metric.label": "视图",
    "say.usage.metric.limits": "额度",
    "say.usage.metric.tokens": "Token",
    "say.usage.mix.cost": "费用构成",
    "say.usage.mix.tokens": "Token 构成",
    "say.usage.more": "还有 {n} 行",
    "say.usage.no_price": "未定价",
    "say.usage.none": "这段时间没有用量。",
    "say.usage.period.day": "24 小时",
    "say.usage.period.label": "时间范围",
    "say.usage.period.month": "30 天",
    "say.usage.period.quarter": "90 天",
    "say.usage.period.week": "7 天",
    "say.usage.sum.saved": "缓存节省",
    "say.usage.threads": "{n} 个对话",
    "say.usage.token_count": "{n} Token",
    "say.usage.total": "合计",
    "say.usage.unpriced_share": "{share} 的 Token 未定价",
    "why.addp.drop_browser": "浏览器无法得知拖入文件夹的位置，请改为输入路径。",
    "why.addp.invalid": "此名称不能用作文件夹名",
    "why.addp.limited": "主机已将此设备限制在其项目内",
    "why.addp.missing": "此文件夹不存在，也无法在这里创建",
    "why.addp.missing_location": "此文件夹不存在",
    "why.addp.name.characters": '名称不能包含 / \\ : * ? " < > |',
    "why.addp.name.edges": "名称不能以空格开头或结尾，也不能以句点结尾",
    "why.addp.name.empty": "请输入名称",
    "why.addp.name.long": "名称太长",
    "why.addp.name.reserved": "此名称为保留名称",
    "why.addp.no_parent": "请选择创建位置",
    "why.addp.notDirectory": "这是文件，不是文件夹",
    "why.addp.outdated": "主机版本太旧，无法从这里添加项目",
    "why.addp.outside": "此设备不能使用这个位置",
    "why.addp.private": "此文件夹存放着主机的私有数据",
    "why.addp.repo_unparsed": "请输入地址、git@host:owner/repo 或 owner/repo",
    "why.addp.taken": "此文件夹已是项目",
    "why.addp.unpaired": "请先配对此设备",
    "why.addp.unreadable": "无法读取此文件夹",
    "why.creation.addingDisabled": "此设备不能添加项目",
    "why.creation.authenticationFailed": "主机的 Git 凭据被拒绝",
    "why.creation.authenticationRequired": "请在主机上登录 Git，或者仓库并不存在",
    "why.creation.destinationOccupied": "目标文件夹不是空的",
    "why.creation.existingFile": "已存在同名项",
    "why.creation.gitFailed": "Git 报告了错误",
    "why.creation.hostUnreachable": "无法连接 Git 服务器",
    "why.creation.interrupted": "准备被中断了",
    "why.creation.invalidName": "名称不可用",
    "why.creation.operationLimit": "同时准备的项目太多",
    "why.creation.other": "准备失败",
    "why.creation.outsideBoundary": "此设备不能使用该位置",
    "why.creation.parentUnavailable": "父文件夹不可用",
    "why.creation.repositoryNotFound": "找不到仓库",
    "why.creation.sourceUnavailable": "源仓库不可用",
    "why.creation.unsupportedSource": "不支持这个来源",
    "why.creation.wait": "请等待项目准备好",
    "why.creation.writeFailed": "无法写入文件",
    "why.exec.disabled": "在设置里停用了",
    "why.exec.not_logged_in": "还没有登录",
    "why.exec.unknown": "现在用不了",
    "why.model.endpoint_unreachable": "连不上端点",
  },
};
