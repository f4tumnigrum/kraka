export type MessageKey =
  | "act.addp.add"
  | "act.addp.back"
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
  | "act.agent.merge"
  | "act.agent.open"
  | "act.agent.stop"
  | "act.agent.stop_tree"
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
  | "act.ask.dismiss"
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
  | "act.common.confirm"
  | "act.common.copy_id"
  | "act.common.details"
  | "act.common.keep"
  | "act.common.retry"
  | "act.common.undo"
  | "act.composer.attach"
  | "act.composer.clear"
  | "act.composer.detach"
  | "act.composer.model"
  | "act.composer.release"
  | "act.composer.send"
  | "act.conn.copy_details"
  | "act.conn.frames_on"
  | "act.creation.dismiss"
  | "act.ctx.compact"
  | "act.ctxw.compact"
  | "act.desk.keep"
  | "act.desk.open"
  | "act.desk.restart"
  | "act.desk.stop"
  | "act.dev.acknowledge"
  | "act.dev.activity"
  | "act.dev.allow"
  | "act.dev.connect"
  | "act.dev.copy_address"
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
  | "act.diag.export"
  | "act.diff.accept_hunk"
  | "act.diff.reject_hunk"
  | "act.diff.view_recorded"
  | "act.exec.back"
  | "act.exec.check_again"
  | "act.exec.copy"
  | "act.exec.forget"
  | "act.exec.get"
  | "act.exec.open"
  | "act.exec.probe"
  | "act.exec.sign_in"
  | "act.exec.turn_off"
  | "act.exec.turn_on"
  | "act.file.add_deny_read"
  | "act.fork"
  | "act.frame.app_menu"
  | "act.frame.resize_sidebar"
  | "act.frame.toggle_sidebar"
  | "act.git.commit_and_merge"
  | "act.git.run_setup_in_terminal"
  | "act.git.setup_dont_wait"
  | "act.grant.issue"
  | "act.grant.revoke"
  | "act.handoff.ask_next"
  | "act.handoff.cancel"
  | "act.handoff.open"
  | "act.handoff.proceed"
  | "act.handoff.stop_reply"
  | "act.handoff.switch_now"
  | "act.handoff.undo_switch"
  | "act.handoff.use_window"
  | "act.input.queue"
  | "act.input.queue_instead"
  | "act.interject.resend"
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
  | "act.list.collapse_all"
  | "act.list.copy_path"
  | "act.list.dismiss"
  | "act.list.expand_all"
  | "act.list.mark_read"
  | "act.list.more"
  | "act.list.new"
  | "act.list.new_in"
  | "act.list.new_scratch"
  | "act.list.notices"
  | "act.list.older"
  | "act.list.pin"
  | "act.list.project.add"
  | "act.list.remove"
  | "act.list.remove_confirm"
  | "act.list.rename"
  | "act.list.show_archived"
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
  | "act.mcp.login"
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
  | "act.model.adopt"
  | "act.model.declare_no_tools"
  | "act.new.full_access_for_conv"
  | "act.notify.open_settings"
  | "act.notify.test"
  | "act.pair.begin"
  | "act.pair.confirm"
  | "act.pair.reject"
  | "act.pair.request"
  | "act.pair.restart"
  | "act.pair.resume"
  | "act.pair.trust"
  | "act.pair.use_link"
  | "act.pairx.hide_full"
  | "act.pairx.reload"
  | "act.pairx.show_full"
  | "act.pairx.start_over"
  | "act.park.continue"
  | "act.park.retry"
  | "act.park.rewind"
  | "act.park.view_changes"
  | "act.plat.known_limits"
  | "act.poai.continue_with_chatgpt"
  | "act.poai.manage_usage"
  | "act.poai.use_api_key"
  | "act.policy.choose"
  | "act.port.ask_agent_unsandboxed"
  | "act.port.net_open"
  | "act.port.run_in_terminal"
  | "act.port.static_preview"
  | "act.project.cleanup"
  | "act.project.convert"
  | "act.project.copy_path"
  | "act.project.more"
  | "act.project.open"
  | "act.project.remove"
  | "act.project.remove_confirm"
  | "act.project.remove_more"
  | "act.project.rename"
  | "act.project.rename_more"
  | "act.q.skip"
  | "act.queue.collapse"
  | "act.queue.expand"
  | "act.queue.release"
  | "act.queue.resume"
  | "act.queue.save"
  | "act.queue.withdraw"
  | "act.quota.risk_info"
  | "act.rbk.apply"
  | "act.rbk.before_turn"
  | "act.rbk.cancel"
  | "act.rbk.go_elsewhere"
  | "act.rbk.keep"
  | "act.rbk.overwrite"
  | "act.rbk.restart_native"
  | "act.rbk.resume"
  | "act.rbk.save_copy"
  | "act.rbk.undo"
  | "act.rbk.undo_files"
  | "act.rbk.workspace_to"
  | "act.recent.more"
  | "act.relocate.confirm"
  | "act.relocate.open"
  | "act.repo.branch"
  | "act.repo.close_panel"
  | "act.repo.commit"
  | "act.repo.commit_push"
  | "act.repo.commit_push_pull"
  | "act.repo.create_branch"
  | "act.repo.dismiss"
  | "act.repo.link"
  | "act.repo.open_panel"
  | "act.repo.open_pull"
  | "act.repo.pull_behind"
  | "act.repo.pull_request"
  | "act.repo.push"
  | "act.repo.push_pull"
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
  | "act.start.binding"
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
  | "act.tl.hide_changes"
  | "act.tl.inspect_step"
  | "act.tl.latest"
  | "act.tl.more_choices"
  | "act.tl.open_thread"
  | "act.tl.remove_queued"
  | "act.tl.revert_files"
  | "act.tl.revert_keep"
  | "act.tl.save_secret"
  | "act.tl.send_now"
  | "act.tl.submit"
  | "act.tl.tool.copy_command"
  | "act.tl.tool.copy_output"
  | "act.tl.tool.open_link"
  | "act.tl.view_changes"
  | "act.tool.earlier_calls"
  | "act.tool.load_input"
  | "act.tool.open_script"
  | "act.tool.view_changes"
  | "act.trust.confirm"
  | "act.trust.open"
  | "act.trust.revoke_all"
  | "act.trust.revoke_one"
  | "act.turn.edit"
  | "act.turn.interrupt"
  | "act.worktree.rebuild"
  | "enum.ApprovalDelivery.delivered"
  | "enum.ApprovalDelivery.failed"
  | "enum.ApprovalDelivery.moot"
  | "enum.ApprovalDelivery.not_applicable"
  | "enum.ApprovalDelivery.pending"
  | "enum.AskMode.always"
  | "enum.AskMode.never"
  | "enum.AskMode.on_escalation"
  | "enum.Assurance.gate"
  | "enum.Assurance.none"
  | "enum.Assurance.os_executor"
  | "enum.Assurance.os_kraka"
  | "enum.AuthKind.api_key"
  | "enum.AuthKind.chatgpt_oauth"
  | "enum.AuthKind.none"
  | "enum.AuthzBy.approval"
  | "enum.AuthzBy.executor_self"
  | "enum.AuthzBy.grant"
  | "enum.AuthzBy.policy"
  | "enum.AuthzBy.sandbox"
  | "enum.Baseline.absent"
  | "enum.Baseline.building"
  | "enum.Baseline.ready"
  | "enum.Baseline.stale"
  | "enum.CapabilityClass.agent_native"
  | "enum.CapabilityClass.conversation"
  | "enum.CapabilityClass.delegate"
  | "enum.CapabilityClass.exec"
  | "enum.CapabilityClass.exec_unsandboxed"
  | "enum.CapabilityClass.fs_read"
  | "enum.CapabilityClass.fs_write"
  | "enum.CapabilityClass.mcp_tool"
  | "enum.CapabilityClass.net_connect"
  | "enum.CapabilityClass.plan_exit"
  | "enum.CapabilityClass.port_forward"
  | "enum.CapabilityClass.protected_write"
  | "enum.CapabilityClass.repo_config"
  | "enum.CapabilityClass.unknown"
  | "enum.CheckpointKind.action"
  | "enum.CheckpointKind.baseline"
  | "enum.CheckpointKind.review"
  | "enum.CheckpointKind.safety"
  | "enum.CheckpointKind.turn"
  | "enum.CheckpointState.abandoned"
  | "enum.CheckpointState.captured"
  | "enum.CheckpointState.capturing"
  | "enum.CheckpointState.expired"
  | "enum.CheckpointState.unavailable"
  | "enum.ChildOmitted.nothing_trusted"
  | "enum.ChildOmitted.parent_partial"
  | "enum.ChildOmitted.unknown"
  | "enum.CleanupOutcome.cleaned"
  | "enum.CleanupOutcome.kept"
  | "enum.CloseReason.auth_failed"
  | "enum.CloseReason.device_expired"
  | "enum.CloseReason.device_revoked"
  | "enum.CloseReason.handshake_timeout"
  | "enum.CloseReason.idle"
  | "enum.CloseReason.lagged_out"
  | "enum.CloseReason.overloaded"
  | "enum.CloseReason.protocol_error"
  | "enum.CloseReason.remote_disabled"
  | "enum.CloseReason.restart"
  | "enum.CloseReason.shutdown"
  | "enum.CloseReason.upgrade"
  | "enum.CloseReason.version_unsupported"
  | "enum.CompactTrigger.auto"
  | "enum.CompactTrigger.manual"
  | "enum.Confidence.certain"
  | "enum.Confidence.likely"
  | "enum.Confidence.unknown"
  | "enum.ConfigClass.command"
  | "enum.ConfigClass.external"
  | "enum.ConfigClass.hooks"
  | "enum.ConfigClass.instructions"
  | "enum.ConfigClass.kraka_other"
  | "enum.ConfigClass.mcp"
  | "enum.ConfigClass.skill"
  | "enum.ContextLabel.agent_reply"
  | "enum.ContextLabel.command"
  | "enum.ContextLabel.delegation"
  | "enum.ContextLabel.environment"
  | "enum.ContextLabel.external_changes"
  | "enum.ContextLabel.file_ref"
  | "enum.ContextLabel.handoff"
  | "enum.ContextLabel.hook"
  | "enum.ContextLabel.interrupted"
  | "enum.ContextLabel.memory"
  | "enum.ContextLabel.plan_mode"
  | "enum.ContextLabel.project_instructions"
  | "enum.ContextLabel.reminder"
  | "enum.ContextLabel.reread"
  | "enum.ContextLabel.skill"
  | "enum.ContextLabel.skill_catalog"
  | "enum.ContextLabel.tool_catalog"
  | "enum.ContextLabel.unknown"
  | "enum.ConvPlace.new_worktree"
  | "enum.ConvPlace.primary"
  | "enum.ConvPlace.workspace"
  | "enum.ConvStatus.failed"
  | "enum.ConvStatus.held"
  | "enum.ConvStatus.idle"
  | "enum.ConvStatus.interrupted"
  | "enum.ConvStatus.running"
  | "enum.ConvStatus.stopping"
  | "enum.ConvStatus.unbound"
  | "enum.ConvStatus.waiting_agents"
  | "enum.ConvStatus.waiting_user"
  | "enum.Decision.allow"
  | "enum.Decision.deny"
  | "enum.DecisionDone.allow"
  | "enum.DecisionDone.deny"
  | "enum.DegradeWhy.net_allowlist_unsupported"
  | "enum.DegradeWhy.no_os_boundary"
  | "enum.DegradeWhy.unknown"
  | "enum.DelegateContext.fork"
  | "enum.DelegateContext.handoff"
  | "enum.DelegateContext.none"
  | "enum.DelegateMode.background"
  | "enum.DelegateMode.wait"
  | "enum.DenialSource.executor"
  | "enum.DenialSource.os_log"
  | "enum.DenialSource.output"
  | "enum.DenialSource.proxy"
  | "enum.DenialSource.seccomp"
  | "enum.DenialSource.unknown"
  | "enum.DenyCause.expired"
  | "enum.DenyCause.hook"
  | "enum.DenyCause.policy"
  | "enum.DenyCause.user"
  | "enum.DeviceKind.cli"
  | "enum.DeviceKind.desktop"
  | "enum.DeviceKind.share"
  | "enum.DeviceKind.web"
  | "enum.DeviceState.active"
  | "enum.DeviceState.expired"
  | "enum.DeviceState.revoked"
  | "enum.DeviceTier.full"
  | "enum.DeviceTier.read_only"
  | "enum.DeviceTier.restricted"
  | "enum.DisplayKind.delete"
  | "enum.DisplayKind.edit"
  | "enum.DisplayKind.execute"
  | "enum.DisplayKind.fetch"
  | "enum.DisplayKind.mcp"
  | "enum.DisplayKind.move"
  | "enum.DisplayKind.other"
  | "enum.DisplayKind.plan"
  | "enum.DisplayKind.question"
  | "enum.DisplayKind.read"
  | "enum.DisplayKind.search"
  | "enum.DisplayKind.task"
  | "enum.DisplayKind.unknown"
  | "enum.Executor.acp"
  | "enum.Executor.claude_code"
  | "enum.Executor.codex"
  | "enum.Executor.kernel"
  | "enum.Executor.opencode"
  | "enum.Executor.pi"
  | "enum.ExtUnitWhy.unknown"
  | "enum.FileChange.created"
  | "enum.FileChange.deleted"
  | "enum.FileChange.modified"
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
  | "enum.FsScope.read_only"
  | "enum.FsScope.unrestricted"
  | "enum.FsScope.workspace_write"
  | "enum.GrantScope.conversation"
  | "enum.GrantScope.conversation_tree"
  | "enum.GrantScope.global"
  | "enum.GrantScope.once"
  | "enum.GrantScope.project"
  | "enum.GrantScope.turn"
  | "enum.GrantState.active"
  | "enum.GrantState.consumed"
  | "enum.GrantState.expired"
  | "enum.GrantState.revoked"
  | "enum.GrantState.suspended"
  | "enum.HandoffBlocked.blockers_unresolved"
  | "enum.HandoffBlocked.handoff_pending"
  | "enum.HandoffBlocked.turn_active"
  | "enum.HandoffBlocked.unknown"
  | "enum.HandoffLoss.assurance_lower"
  | "enum.HandoffLoss.background_job"
  | "enum.HandoffLoss.budget_trimmed"
  | "enum.HandoffLoss.changed_files_unlisted"
  | "enum.HandoffLoss.checkpoint_unavailable"
  | "enum.HandoffLoss.ext_surfaces"
  | "enum.HandoffLoss.grant_below_assurance"
  | "enum.HandoffLoss.imported_history"
  | "enum.HandoffLoss.input_attachment"
  | "enum.HandoffLoss.long_text_truncated"
  | "enum.HandoffLoss.native_compaction"
  | "enum.HandoffLoss.native_hidden_state"
  | "enum.HandoffLoss.no_recall"
  | "enum.HandoffLoss.policy_adjusted"
  | "enum.HandoffLoss.reasoning_text"
  | "enum.HandoffLoss.redacted_content"
  | "enum.HandoffLoss.signed_reasoning"
  | "enum.HandoffLoss.subagent_detail"
  | "enum.HandoffLoss.task_unavailable"
  | "enum.HandoffLoss.tool_call_structure"
  | "enum.HandoffLoss.unknown"
  | "enum.HandoffLoss.unresolved_call"
  | "enum.HandoffLoss.window_too_small"
  | "enum.HandoffMethod.kernel_segment"
  | "enum.HandoffMethod.native_inject"
  | "enum.HandoffMethod.prefixed_input"
  | "enum.HandoffMode.delta"
  | "enum.HandoffMode.full"
  | "enum.HandoffState.cancelled"
  | "enum.HandoffState.committed"
  | "enum.HandoffState.delivered"
  | "enum.HandoffState.failed"
  | "enum.HandoffTier.large"
  | "enum.HandoffTier.medium"
  | "enum.HandoffTier.small"
  | "enum.HookEffect.blocked"
  | "enum.HookEffect.context"
  | "enum.HookEffect.error"
  | "enum.HookEffect.none"
  | "enum.InterjectState.admitted"
  | "enum.InterjectState.converted"
  | "enum.InterjectState.delivered"
  | "enum.InterjectState.seen"
  | "enum.InterjectState.void"
  | "enum.InterjectVoid.unknown"
  | "enum.InterruptReason.daemon_restart"
  | "enum.InterruptReason.executor_exit"
  | "enum.InterruptReason.handoff"
  | "enum.InterruptReason.limit"
  | "enum.InterruptReason.parent"
  | "enum.InterruptReason.shutdown"
  | "enum.InterruptReason.sleep"
  | "enum.InterruptReason.upgrade"
  | "enum.InterruptReason.user"
  | "enum.ItemKind.assistant_text"
  | "enum.ItemKind.compaction"
  | "enum.ItemKind.context_note"
  | "enum.ItemKind.event"
  | "enum.ItemKind.handoff"
  | "enum.ItemKind.hook"
  | "enum.ItemKind.hosted_tool"
  | "enum.ItemKind.interjection"
  | "enum.ItemKind.notice"
  | "enum.ItemKind.opaque"
  | "enum.ItemKind.parking"
  | "enum.ItemKind.plan"
  | "enum.ItemKind.reasoning"
  | "enum.ItemKind.rewind"
  | "enum.ItemKind.tool"
  | "enum.ItemKind.user_input"
  | "enum.JobEndReason.daemon_restart"
  | "enum.JobEndReason.exit"
  | "enum.JobEndReason.limit"
  | "enum.JobEndReason.stopped"
  | "enum.JobEndReason.unknown"
  | "enum.KeyProtection.file"
  | "enum.KeyProtection.hardware"
  | "enum.KeyProtection.os_keystore"
  | "enum.KeyProtection.webcrypto"
  | "enum.LeftReason.after"
  | "enum.LeftReason.before"
  | "enum.LeftReason.mixed"
  | "enum.LossLevel.blocker"
  | "enum.LossLevel.info"
  | "enum.LossLevel.notice"
  | "enum.LossLevel.warning"
  | "enum.NetMode.allowlist"
  | "enum.NetMode.off"
  | "enum.NetMode.open"
  | "enum.PermissionMode.ask"
  | "enum.PermissionMode.edits"
  | "enum.PermissionMode.open"
  | "enum.PlanAction.create"
  | "enum.PlanAction.delete"
  | "enum.PlanAction.restore"
  | "enum.PlanStatus.completed"
  | "enum.PlanStatus.in_progress"
  | "enum.PlanStatus.pending"
  | "enum.PolicyPreset.ask"
  | "enum.PolicyPreset.full_access"
  | "enum.PolicyPreset.unattended"
  | "enum.PolicyPreset.workspace_auto"
  | "enum.PolicySource.conversation"
  | "enum.PolicySource.default"
  | "enum.PolicySource.global"
  | "enum.PolicySource.project"
  | "enum.ProviderErrClass.auth_expired"
  | "enum.ProviderErrClass.auth_invalid"
  | "enum.ProviderErrClass.content_filtered"
  | "enum.ProviderErrClass.context_overflow"
  | "enum.ProviderErrClass.invalid_request"
  | "enum.ProviderErrClass.model_not_found"
  | "enum.ProviderErrClass.network"
  | "enum.ProviderErrClass.overloaded"
  | "enum.ProviderErrClass.payload_too_large"
  | "enum.ProviderErrClass.policy_denied"
  | "enum.ProviderErrClass.protocol"
  | "enum.ProviderErrClass.quota"
  | "enum.ProviderErrClass.rate_limit"
  | "enum.ProviderErrClass.replay_rejected"
  | "enum.ProviderErrClass.server_error"
  | "enum.ProviderErrClass.timeout"
  | "enum.ProviderErrClass.unknown"
  | "enum.QuestionInvalid.no_free_text"
  | "enum.QuestionInvalid.no_options"
  | "enum.QuestionInvalid.not_multi"
  | "enum.QuestionInvalid.unknown_id"
  | "enum.QuestionInvalid.unknown_option"
  | "enum.ReasoningForm.full"
  | "enum.ReasoningForm.none"
  | "enum.ReasoningForm.summary"
  | "enum.ReasoningForm.unknown"
  | "enum.ReplyStatus.completed"
  | "enum.ReplyStatus.failed"
  | "enum.ReplyStatus.interrupted"
  | "enum.ReplyStatus.not_started"
  | "enum.RollbackState.applying"
  | "enum.RollbackState.done"
  | "enum.RollbackState.done_with_conflicts"
  | "enum.RollbackState.failed"
  | "enum.RollbackState.planned"
  | "enum.RollbackState.safeguarded"
  | "enum.RollbackState.undone"
  | "enum.SecRuleGroup.api_key"
  | "enum.SecRuleGroup.auth_header"
  | "enum.SecRuleGroup.cloud"
  | "enum.SecRuleGroup.code_host"
  | "enum.SecRuleGroup.config_value"
  | "enum.SecRuleGroup.jwt"
  | "enum.SecRuleGroup.kraka_link"
  | "enum.SecRuleGroup.messaging"
  | "enum.SecRuleGroup.private_key"
  | "enum.SecRuleGroup.url_credential"
  | "enum.SettleItem.checkpoint"
  | "enum.SettleItem.search_index"
  | "enum.SettleItem.title"
  | "enum.SettleItem.usage"
  | "enum.SettleState.done"
  | "enum.SettleState.failed"
  | "enum.SettleState.pending"
  | "enum.SettleState.unavailable"
  | "enum.StopEvidence.confirmed"
  | "enum.StopEvidence.killed"
  | "enum.StopEvidence.process_gone"
  | "enum.StopEvidence.unconfirmed_timeout"
  | "enum.SwitchLoss.unknown"
  | "enum.SwitchRefusal.inputTooLarge"
  | "enum.SwitchRefusal.invalidState"
  | "enum.SwitchRefusal.sourceUnavailable"
  | "enum.SwitchRefusal.targetUnavailable"
  | "enum.SwitchRefusal.unsupported"
  | "enum.TimerState.cancelled"
  | "enum.TimerState.daemon_restart"
  | "enum.TimerState.due"
  | "enum.TimerState.pending"
  | "enum.TlsTermination.daemon"
  | "enum.TlsTermination.own_device"
  | "enum.TlsTermination.third_party"
  | "enum.ToolMode.code_only"
  | "enum.ToolMode.direct"
  | "enum.ToolMode.mixed"
  | "enum.ToolName.apply_patch"
  | "enum.ToolName.ask_user"
  | "enum.ToolName.call"
  | "enum.ToolName.checkpoint_diff"
  | "enum.ToolName.code"
  | "enum.ToolName.conversation_create"
  | "enum.ToolName.conversation_list"
  | "enum.ToolName.conversation_send"
  | "enum.ToolName.delegate"
  | "enum.ToolName.edit_file"
  | "enum.ToolName.history_search"
  | "enum.ToolName.job_stop"
  | "enum.ToolName.read_file"
  | "enum.ToolName.send_message"
  | "enum.ToolName.shell"
  | "enum.ToolName.skill"
  | "enum.ToolName.stop_agent"
  | "enum.ToolName.tool_search"
  | "enum.ToolName.unknown"
  | "enum.ToolName.wake"
  | "enum.ToolName.web_fetch"
  | "enum.ToolName.web_search"
  | "enum.ToolName.write_file"
  | "enum.ToolState.awaiting_approval"
  | "enum.ToolState.called"
  | "enum.ToolState.composing"
  | "enum.ToolState.ended"
  | "enum.ToolState.incomplete"
  | "enum.ToolState.malformed"
  | "enum.ToolState.partial"
  | "enum.ToolState.running"
  | "enum.ToolStatus.cancelled"
  | "enum.ToolStatus.denied"
  | "enum.ToolStatus.error"
  | "enum.ToolStatus.interrupted"
  | "enum.ToolStatus.ok"
  | "enum.ToolStatus.timeout"
  | "enum.TurnMode.normal"
  | "enum.TurnMode.plan"
  | "enum.TurnOutcome.completed"
  | "enum.TurnOutcome.failed"
  | "enum.TurnOutcome.interrupted"
  | "enum.TurnOutcome.withdrawn"
  | "enum.TurnState.awaiting_recovery"
  | "enum.TurnState.ended"
  | "enum.TurnState.queued"
  | "enum.TurnState.running"
  | "enum.TurnState.stopping"
  | "enum.TurnSubstate.compacting"
  | "enum.TurnSubstate.idle_agent"
  | "enum.TurnSubstate.running_tool"
  | "enum.TurnSubstate.streaming"
  | "enum.TurnSubstate.waiting_approval"
  | "enum.TurnSubstate.waiting_checkpoint"
  | "enum.TurnSubstate.waiting_model"
  | "enum.TurnSubstate.waiting_question"
  | "enum.UncoveredWhy.denied"
  | "enum.UncoveredWhy.expect_unknown"
  | "enum.UncoveredWhy.outside_root"
  | "enum.UncoveredWhy.preimage_missing"
  | "enum.UncoveredWhy.skipped_large"
  | "enum.UncoveredWhy.unknown"
  | "enum.Ungated.background_tasks"
  | "enum.Ungated.extensions"
  | "enum.Ungated.hooks"
  | "enum.Ungated.mcp_servers"
  | "enum.Ungated.other"
  | "enum.Ungated.own_rules"
  | "enum.Ungated.plugins"
  | "enum.Ungated.subagents"
  | "enum.UpdateSide.client"
  | "enum.UpdateSide.daemon"
  | "enum.UpgradeState.committed"
  | "enum.UpgradeState.draining"
  | "enum.UpgradeState.none"
  | "enum.UpgradeState.probation"
  | "enum.UpgradeState.rolled_back"
  | "enum.UpgradeState.staged"
  | "enum.UpgradeState.switching"
  | "enum.VoidReason.unknown"
  | "enum.WaitEnd.cancelled"
  | "enum.WaitEnd.expired"
  | "enum.WaitEnd.resolved"
  | "enum.WaitEnd.voided"
  | "enum.WorkspaceTrust.changed"
  | "enum.WorkspaceTrust.trusted"
  | "enum.WorkspaceTrust.untrusted"
  | "enum.WorktreeState.cleaned"
  | "enum.WorktreeState.ready"
  | "err.adapter.acp.refused"
  | "err.adapter.acp.turn_failed"
  | "err.adapter.acp.turn_limit"
  | "err.adapter.answer_failed"
  | "err.adapter.claude_code.account_blocked"
  | "err.adapter.claude_code.cli_too_old"
  | "err.adapter.claude_code.context_overflow"
  | "err.adapter.claude_code.control_rejected"
  | "err.adapter.claude_code.turn_failed"
  | "err.adapter.claude_code.usage_limit"
  | "err.adapter.codex.blocked_by_provider"
  | "err.adapter.codex.context_overflow"
  | "err.adapter.codex.model_unavailable"
  | "err.adapter.codex.turn_failed"
  | "err.adapter.codex.usage_limit"
  | "err.adapter.compact_failed"
  | "err.adapter.fork_failed"
  | "err.adapter.frame_oversize"
  | "err.adapter.handshake_failed"
  | "err.adapter.handshake_timeout"
  | "err.adapter.inject_failed"
  | "err.adapter.native_aborted"
  | "err.adapter.native_session_busy"
  | "err.adapter.native_session_missing"
  | "err.adapter.not_installed"
  | "err.adapter.not_logged_in"
  | "err.adapter.not_runnable"
  | "err.adapter.opencode.execution_failed"
  | "err.adapter.opencode.execution_lost"
  | "err.adapter.opencode.provider_limit"
  | "err.adapter.opencode.rules_rejected"
  | "err.adapter.opencode.rules_rejected/mismatch"
  | "err.adapter.panicked"
  | "err.adapter.pi.gate_bypassed"
  | "err.adapter.pi.gate_unavailable"
  | "err.adapter.pi.gate_unavailable/load"
  | "err.adapter.pi.turn_failed"
  | "err.adapter.probe_failed"
  | "err.adapter.protocol_violation"
  | "err.adapter.request_gone"
  | "err.adapter.rewind_failed"
  | "err.adapter.self_start"
  | "err.adapter.submit_rejected"
  | "err.adapter.submit_timeout"
  | "err.adapter.submit_unknown"
  | "err.adapter.transport_closed"
  | "err.adapter.unsupported"
  | "err.adapter.version_unreadable"
  | "err.adapter.wrong_phase"
  | "err.approval.already_resolved"
  | "err.approval.not_found"
  | "err.approval.scope_exceeds_max"
  | "err.auth.daemon_identity_mismatch"
  | "err.auth.daemon_proof_invalid"
  | "err.auth.device_expired"
  | "err.auth.device_revoked"
  | "err.auth.local_only"
  | "err.auth.peer_rejected"
  | "err.auth.proof_invalid"
  | "err.auth.register_not_allowed"
  | "err.auth.required"
  | "err.auth.restricted_constraint"
  | "err.auth.restricted_constraint/approval_in_sandbox"
  | "err.auth.restricted_constraint/conv_enforced"
  | "err.auth.restricted_constraint/executor_enforced"
  | "err.auth.restricted_constraint/worktree_clean"
  | "err.auth.scope_denied"
  | "err.auth.throttled"
  | "err.auth.tier_insufficient"
  | "err.binding.already_open"
  | "err.binding.executor_disabled"
  | "err.binding.executor_unavailable"
  | "err.binding.executor_unavailable/disabled"
  | "err.binding.executor_unavailable/not_installed"
  | "err.binding.executor_unavailable/not_logged_in"
  | "err.binding.executor_unavailable/probe_failed"
  | "err.binding.handoff_required"
  | "err.binding.native_session_in_use"
  | "err.binding.not_open"
  | "err.binding.unresponsive"
  | "err.binding.unsupported"
  | "err.binding.unsupported/context_authority"
  | "err.binding.unsupported/image_input"
  | "err.binding.unsupported/manual_compact"
  | "err.binding.unsupported/native_rewind"
  | "err.binding.unsupported/plan_mode"
  | "err.binding.unsupported/step_addressing"
  | "err.binding.untrusted_workspace"
  | "err.binding.version_blocked"
  | "err.checkpoint.not_found"
  | "err.checkpoint.path_not_covered"
  | "err.checkpoint.pending"
  | "err.checkpoint.unavailable"
  | "err.code.deadlock"
  | "err.code.engine_changed"
  | "err.code.fuel_exhausted"
  | "err.code.memory_exceeded"
  | "err.code.nested_limit"
  | "err.code.not_resumable"
  | "err.code.not_resumable/gone"
  | "err.code.not_resumable/not_found"
  | "err.code.not_resumable/not_interrupted"
  | "err.code.not_resumable/other_binding"
  | "err.code.not_resumable/resumed"
  | "err.code.replay_diverged"
  | "err.code.source_too_large"
  | "err.code.syntax_error"
  | "err.code.threw"
  | "err.command.not_found"
  | "err.context.summary_invalid"
  | "err.context.window_exceeded"
  | "err.conv.export_unsupported"
  | "err.conv.export_unsupported/busy"
  | "err.conv.file_unreadable"
  | "err.conv.file_unwritable"
  | "err.conv.file_unwritable/exists"
  | "err.conv.fork_target_invalid"
  | "err.conv.fork_target_invalid/not_ended"
  | "err.conv.fork_target_invalid/withdrawn"
  | "err.conv.import_conflict"
  | "err.conv.import_exists"
  | "err.conv.import_invalid"
  | "err.conv.import_too_large"
  | "err.conv.import_unsupported"
  | "err.conv.imported_readonly"
  | "err.conv.jobs_running"
  | "err.conv.meta_invalid"
  | "err.conv.not_found"
  | "err.conv.not_relocatable"
  | "err.conv.readonly"
  | "err.conv.readonly/damaged"
  | "err.conv.readonly/frozen"
  | "err.conv.redact_target_invalid"
  | "err.conv.ref_invalid"
  | "err.conv.relocate_incomplete"
  | "err.conv.relocate_same"
  | "err.conv.relocation_boundary"
  | "err.conv.retained"
  | "err.conv.rewind_target_invalid"
  | "err.conv.rewind_target_invalid/already_rewound"
  | "err.conv.rewind_target_invalid/not_ended"
  | "err.conv.rewind_target_invalid/not_started"
  | "err.conv.rewind_target_invalid/withdrawn"
  | "err.conv.rollback_pending"
  | "err.conv.turn_active"
  | "err.conversation.broader_policy"
  | "err.conversation.not_found"
  | "err.conversation.not_root"
  | "err.cred.endpoint_invalid"
  | "err.cred.login_failed"
  | "err.cred.login_failed/access_denied"
  | "err.cred.login_failed/client_mismatch"
  | "err.cred.login_failed/plan_usage_not_granted"
  | "err.cred.login_failed/provider_error"
  | "err.cred.login_failed/registration_incomplete"
  | "err.cred.login_failed/state_mismatch"
  | "err.cred.login_not_open"
  | "err.cred.login_pending"
  | "err.cred.login_unsupported"
  | "err.cred.needs_login"
  | "err.cred.needs_login/client_invalid"
  | "err.cred.needs_login/refresh_rejected"
  | "err.cred.needs_login/scope_lost"
  | "err.cred.needs_login/secret_missing"
  | "err.cred.needs_login/storage_retired"
  | "err.cred.not_found"
  | "err.cred.provider_unknown"
  | "err.cred.ref_not_allowed"
  | "err.cred.refresh_failed"
  | "err.cred.secret_invalid"
  | "err.cred.store_failed"
  | "err.daemon.bundle_invalid"
  | "err.daemon.busy"
  | "err.daemon.current_missing"
  | "err.daemon.diag_failed"
  | "err.daemon.diag_scrub_failed"
  | "err.daemon.elevated"
  | "err.daemon.endpoint_untrusted"
  | "err.daemon.home_rejected"
  | "err.daemon.manager_unavailable"
  | "err.daemon.not_coming_up"
  | "err.daemon.not_running"
  | "err.daemon.profile_invalid"
  | "err.daemon.purge_failed"
  | "err.daemon.registration_denied"
  | "err.daemon.stage_failed"
  | "err.daemon.stage_failed/lock_timeout"
  | "err.daemon.startup_file_invalid"
  | "err.daemon.unresponsive"
  | "err.device.full_needs_local"
  | "err.device.key_store_busy"
  | "err.device.key_store_untrusted"
  | "err.device.key_store_untrusted/link"
  | "err.device.key_store_untrusted/lookup_failed"
  | "err.device.key_store_untrusted/not_a_dir"
  | "err.device.key_store_untrusted/not_owned"
  | "err.device.key_store_untrusted/writable_by_others"
  | "err.device.not_active"
  | "err.device.share_tier_fixed"
  | "err.exec.already_started"
  | "err.exec.intent_mismatch"
  | "err.exec.job_limit"
  | "err.exec.job_not_found"
  | "err.exec.job_not_running"
  | "err.exec.job_not_stoppable"
  | "err.exec.job_output_unavailable"
  | "err.exec.launcher_failed"
  | "err.exec.memory_limit"
  | "err.exec.not_ended"
  | "err.exec.output_limit"
  | "err.exec.port_not_owned"
  | "err.exec.request_invalid"
  | "err.exec.spawner_unavailable"
  | "err.exec.spawner_unavailable/unit_limit"
  | "err.exec.stream_closed"
  | "err.exec.ticket_expired"
  | "err.exec.too_many_units"
  | "err.exec.unit_not_found"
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
  | "err.fs.busy"
  | "err.fs.denied"
  | "err.fs.helper_unavailable"
  | "err.fs.io"
  | "err.fs.no_space"
  | "err.fs.not_a_dir"
  | "err.fs.not_a_file"
  | "err.fs.not_found"
  | "err.fs.path_invalid"
  | "err.fs.pattern_invalid"
  | "err.fs.protocol"
  | "err.fs.session_stale"
  | "err.fs.stale"
  | "err.fs.symlink_loop"
  | "err.fs.timeout"
  | "err.fs.too_large"
  | "err.generic.expired"
  | "err.generic.final"
  | "err.generic.retryable"
  | "err.git.auth_required"
  | "err.git.branchExists"
  | "err.git.branchUnavailable"
  | "err.git.branch_checked_out"
  | "err.git.branch_exists"
  | "err.git.busy"
  | "err.git.detached_head"
  | "err.git.dirty"
  | "err.git.failed"
  | "err.git.filter_required"
  | "err.git.identity_missing"
  | "err.git.invalidRef"
  | "err.git.localChanges"
  | "err.git.merge_target_missing"
  | "err.git.no_operation"
  | "err.git.notFastForward"
  | "err.git.not_a_managed_worktree"
  | "err.git.not_a_repo"
  | "err.git.not_installed"
  | "err.git.nothing_to_commit"
  | "err.git.observationFailed"
  | "err.git.operation_in_progress"
  | "err.git.pr_exists"
  | "err.git.pr_failed"
  | "err.git.pr_unsupported_host"
  | "err.git.push_rejected"
  | "err.git.ref_invalid"
  | "err.git.ref_not_found"
  | "err.git.remote_not_found"
  | "err.git.remote_unreachable"
  | "err.git.repositoryUnavailable"
  | "err.git.timeout"
  | "err.git.unsafe_config"
  | "err.git.upstreamUnavailable"
  | "err.git.workspace_busy"
  | "err.git.worktree_limit"
  | "err.git.worktree_root_unusable"
  | "err.grant.invalid"
  | "err.grant.not_active"
  | "err.grant.not_found"
  | "err.grant.not_grantable"
  | "err.handoff.already_started"
  | "err.handoff.blocker_unresolved"
  | "err.handoff.not_pending"
  | "err.handoff.notes_too_large"
  | "err.handoff.pending"
  | "err.handoff.preview_stale"
  | "err.handoff.recall_denied"
  | "err.handoff.recall_out_of_range"
  | "err.handoff.recall_quota_exceeded"
  | "err.handoff.recall_unavailable"
  | "err.handoff.source_invalid"
  | "err.handoff.target_invalid"
  | "err.hook.turn_blocked"
  | "err.import.item_not_applicable"
  | "err.import.item_not_found"
  | "err.interject.no_running_turn"
  | "err.interject.turn_stopping"
  | "err.interject.unsupported"
  | "err.internal.commit_failed"
  | "err.internal.error"
  | "err.internal.unmapped_rule"
  | "err.kernel.call_limit"
  | "err.kernel.contract_violation"
  | "err.kernel.no_progress"
  | "err.kernel.output_blocked"
  | "err.kernel.panicked"
  | "err.kernel.port_timeout"
  | "err.kernel.revoked"
  | "err.log.blob_gone"
  | "err.log.blob_missing"
  | "err.log.damaged"
  | "err.log.draft_invalid"
  | "err.log.draining"
  | "err.log.fenced"
  | "err.log.file_busy"
  | "err.log.file_invalid"
  | "err.log.frozen"
  | "err.log.idem_conflict"
  | "err.log.intervened"
  | "err.log.kind_gated"
  | "err.log.not_found"
  | "err.log.not_permitted"
  | "err.log.registry_invalid"
  | "err.log.removed"
  | "err.log.rule_violation"
  | "err.log.too_large"
  | "err.log.unknown_kind"
  | "err.log.unsupported"
  | "err.mcp.auth_required"
  | "err.mcp.auth_unsupported"
  | "err.mcp.input_required"
  | "err.mcp.login_not_applicable"
  | "err.mcp.protocol"
  | "err.mcp.secret_in_config"
  | "err.mcp.server_id_invalid"
  | "err.mcp.server_not_found"
  | "err.mcp.server_unavailable"
  | "err.mcp.start_failed"
  | "err.mcp.timeout"
  | "err.mcp.tool_not_found"
  | "err.mcp.transport"
  | "err.mcp.url_not_allowed"
  | "err.memory.disabled"
  | "err.memory.invalid_name"
  | "err.memory.not_found"
  | "err.memory.scope_full"
  | "err.memory.secret_detected"
  | "err.memory.stale"
  | "err.memory.too_large"
  | "err.net.blocked_address"
  | "err.net.connect_failed"
  | "err.net.content_unsupported"
  | "err.net.http_status"
  | "err.net.resolve_failed"
  | "err.net.timeout"
  | "err.net.url_invalid"
  | "err.pack.fetch_failed"
  | "err.pack.online_disabled"
  | "err.pack.rejected"
  | "err.pack.version_unavailable"
  | "err.pair.claim_inconsistent"
  | "err.pair.claim_refused"
  | "err.pair.entrypoint_unavailable"
  | "err.pair.expired"
  | "err.pair.not_open"
  | "err.pair.too_many_open"
  | "err.policy.preset_unavailable"
  | "err.port.already_allowed"
  | "err.port.connect_failed"
  | "err.port.connect_failed/refused"
  | "err.port.connect_failed/timeout"
  | "err.port.not_allowed"
  | "err.port.reserved"
  | "err.port.stream_closed"
  | "err.port.too_many_forwards"
  | "err.project.in_use"
  | "err.project.not_active"
  | "err.project.not_scratch"
  | "err.project.round_running"
  | "err.project.scratch_fixed"
  | "err.project.thread_count_changed"
  | "err.project.version_conflict"
  | "err.proto.cmd_conflict"
  | "err.proto.cmd_outcome_unknown"
  | "err.proto.connection_lost"
  | "err.proto.invalid_params"
  | "err.proto.invalid_params/too_large"
  | "err.proto.invalid_request"
  | "err.proto.method_not_found"
  | "err.proto.overloaded"
  | "err.proto.parse_error"
  | "err.proto.rate_limited"
  | "err.proto.state_invalid"
  | "err.proto.stream_corrupt"
  | "err.proto.unavailable"
  | "err.proto.unavailable/draining"
  | "err.proto.unavailable/recovering"
  | "err.proto.unavailable/safe_mode"
  | "err.proto.unavailable/starting"
  | "err.proto.unavailable/stopping"
  | "err.proto.usage_invalid"
  | "err.proto.version_unsupported"
  | "err.provider.auth_invalid"
  | "err.provider.blob_missing"
  | "err.provider.content_filtered"
  | "err.provider.context_overflow"
  | "err.provider.invalid_request"
  | "err.provider.model_not_found"
  | "err.provider.network"
  | "err.provider.overloaded"
  | "err.provider.payload_too_large"
  | "err.provider.policy_denied"
  | "err.provider.protocol"
  | "err.provider.quota_exhausted"
  | "err.provider.rate_limited"
  | "err.provider.replay_rejected"
  | "err.provider.request_invalid"
  | "err.provider.route_invalid"
  | "err.provider.rules_unsupported"
  | "err.provider.server_error"
  | "err.provider.switch_blocked"
  | "err.provider.switch_noop"
  | "err.provider.timeout"
  | "err.provider.unsupported"
  | "err.question.already_answered"
  | "err.question.invalid_answer"
  | "err.question.not_found"
  | "err.queue.changed"
  | "err.queue.mismatch"
  | "err.queue.not_held"
  | "err.quota.response_unrecognized"
  | "err.range.1000"
  | "err.range.1100"
  | "err.range.1200"
  | "err.range.2000"
  | "err.range.2100"
  | "err.range.3000"
  | "err.range.3100"
  | "err.range.3200"
  | "err.range.3300"
  | "err.range.4000"
  | "err.range.4100"
  | "err.range.4200"
  | "err.range.4400"
  | "err.range.4500"
  | "err.range.4600"
  | "err.range.5000"
  | "err.range.5100"
  | "err.range.5200"
  | "err.range.5300"
  | "err.range.5400"
  | "err.range.6000"
  | "err.range.6100"
  | "err.range.7000"
  | "err.range.7100"
  | "err.range.8000"
  | "err.range.8100"
  | "err.range.8200"
  | "err.range.9000"
  | "err.remote.entrypoint_invalid"
  | "err.remote.entrypoint_invalid/lan_daemon"
  | "err.remote.entrypoint_invalid/listen_conflict"
  | "err.remote.entrypoint_invalid/plain_needs_loopback"
  | "err.remote.entrypoint_invalid/tls_files_missing"
  | "err.remote.entrypoint_not_found"
  | "err.remote.entrypoint_url_in_use"
  | "err.remote.env_unknown"
  | "err.remote.identity_unavailable"
  | "err.remote.listen_failed"
  | "err.remote.needs_local"
  | "err.remote.push_disabled"
  | "err.remote.push_endpoint_invalid"
  | "err.remote.push_unavailable"
  | "err.remote.share_expiry_invalid"
  | "err.remote.share_not_found"
  | "err.remote.tls_unavailable"
  | "err.remote.tls_unexpected_cert"
  | "err.remote.tls_untrusted"
  | "err.remote.tls_untrusted/expired"
  | "err.remote.tls_untrusted/name"
  | "err.rollback.cancelled"
  | "err.rollback.confirm_required"
  | "err.rollback.decision_invalid"
  | "err.rollback.hunk_invalid"
  | "err.rollback.hunk_stale"
  | "err.rollback.in_progress"
  | "err.rollback.item_already_decided"
  | "err.rollback.item_not_found"
  | "err.rollback.item_stale"
  | "err.rollback.not_found"
  | "err.rollback.nothing_to_do"
  | "err.rollback.plan_stale"
  | "err.rollback.plan_too_large"
  | "err.rollback.safeguard_failed"
  | "err.rollback.state_invalid"
  | "err.rollback.undo_unavailable"
  | "err.rollback.workspace_busy"
  | "err.sandbox.backend_unsupported"
  | "err.sandbox.spec_too_large"
  | "err.sandbox.workspace_unresolved"
  | "err.setting.constraint_violated"
  | "err.setting.invalid_value"
  | "err.setting.not_settable"
  | "err.setting.scope_not_allowed"
  | "err.setting.unknown_key"
  | "err.skill.not_found"
  | "err.skill.unavailable"
  | "err.store.closed"
  | "err.store.corrupt"
  | "err.store.engine_unsupported"
  | "err.store.format_too_new"
  | "err.store.format_too_old"
  | "err.store.full"
  | "err.store.guard_violation"
  | "err.store.halted"
  | "err.store.invalid_data_dir"
  | "err.store.migration_failed"
  | "err.store.unsupported_filesystem"
  | "err.store.workspace_db_unavailable"
  | "err.subagent.child_not_found"
  | "err.subagent.disabled"
  | "err.subagent.limit"
  | "err.subagent.name_taken"
  | "err.subagent.no_capacity"
  | "err.subagent.target_unavailable"
  | "err.subagent.tool_unavailable"
  | "err.subagent.worktree_unavailable"
  | "err.sync.not_subscribed"
  | "err.sync.scope_invalid"
  | "err.sync.scope_unavailable"
  | "err.sync.too_large"
  | "err.sync.too_many_subscriptions"
  | "err.term.generation_mismatch"
  | "err.term.input_overflow"
  | "err.term.limit"
  | "err.term.not_found"
  | "err.term.spawn_failed"
  | "err.timer.limit"
  | "err.timer.too_far"
  | "err.tool.denied"
  | "err.tool.input_invalid"
  | "err.tool.match_failed"
  | "err.tool.no_change"
  | "err.tool.not_nestable"
  | "err.tool.not_text"
  | "err.tool.patch_invalid"
  | "err.tool.patch_partial"
  | "err.tool.plan_timeout"
  | "err.tool.target_exists"
  | "err.tool.target_unseen"
  | "err.tool.unknown"
  | "err.turn.already_ended"
  | "err.turn.already_stopping"
  | "err.turn.continue_target_invalid"
  | "err.turn.input_invalid"
  | "err.turn.input_invalid/too_large"
  | "err.turn.not_active"
  | "err.turn.not_found"
  | "err.turn.not_queued"
  | "err.turn.queue_full"
  | "err.turn.subagent_restricted"
  | "err.upgrade.fetch_failed"
  | "err.upgrade.fetch_failed/not_allowed"
  | "err.upgrade.in_progress"
  | "err.upgrade.incompatible"
  | "err.upgrade.not_newer"
  | "err.upgrade.nothing_staged"
  | "err.upgrade.online_disabled"
  | "err.upgrade.online_disabled/build"
  | "err.upgrade.pinned"
  | "err.upgrade.previously_failed"
  | "err.upgrade.release_rejected"
  | "err.upgrade.release_rejected/bad_signature"
  | "err.upgrade.release_rejected/wrong_target"
  | "err.upgrade.selfcheck_failed"
  | "err.upgrade.slot_invalid"
  | "err.upgrade.stage_failed"
  | "err.upgrade.stage_failed/no_space"
  | "err.upgrade.unavailable"
  | "err.usage.query_too_large"
  | "err.workspace.change_not_found"
  | "err.workspace.change_open"
  | "err.workspace.cleaned"
  | "err.workspace.config_too_large"
  | "err.workspace.in_use"
  | "err.workspace.last_in_project"
  | "err.workspace.managed_worktree"
  | "err.workspace.not_active"
  | "err.workspace.other_project"
  | "err.workspace.path_denied"
  | "err.workspace.path_outside_root"
  | "err.workspace.root_invalid"
  | "err.workspace.root_overlaps"
  | "err.workspace.root_unusable"
  | "err.workspace.root_unusable/contains_data_dir"
  | "err.workspace.root_unusable/contains_state_dir"
  | "err.workspace.root_unusable/git_not_a_dir"
  | "err.workspace.root_unusable/inside_data_dir"
  | "err.workspace.root_unusable/inside_state_dir"
  | "err.workspace.root_unusable/not_a_dir"
  | "err.workspace.root_unusable/not_found"
  | "err.workspace.root_unusable/unreadable"
  | "err.workspace.scan_failed"
  | "err.workspace.scan_too_large"
  | "install.warning.bundle_newer"
  | "install.warning.bundle_older"
  | "install.warning.home_backed_up"
  | "install.warning.home_missing"
  | "install.warning.linger_denied"
  | "install.warning.no_gui_session"
  | "install.warning.no_sandbox"
  | "install.warning.pending_reload"
  | "install.warning.unknown"
  | "install.warning.unmanaged_ssh"
  | "local.client.client_too_old"
  | "local.client.code_reused"
  | "local.client.connection_lost"
  | "local.client.daemon_too_old"
  | "local.client.daemon_unresponsive"
  | "local.client.desktop.bundle_invalid"
  | "local.client.desktop.cli_failed"
  | "local.client.desktop.cli_timeout"
  | "local.client.desktop.core_crash_loop"
  | "local.client.desktop.core_unavailable"
  | "local.client.desktop.desk_dir_foreign"
  | "local.client.desktop.editor_bad_path"
  | "local.client.desktop.editor_failed"
  | "local.client.desktop.editor_missing"
  | "local.client.desktop.editor_not_found"
  | "local.client.desktop.editor_remote"
  | "local.client.desktop.elevated"
  | "local.client.desktop.env_already_known"
  | "local.client.desktop.forward_bind_failed"
  | "local.client.desktop.home_inside_desk"
  | "local.client.desktop.key_locked"
  | "local.client.desktop.key_role_unsupported"
  | "local.client.desktop.launcher_refused"
  | "local.client.desktop.link_refused"
  | "local.client.desktop.meta_bad_key"
  | "local.client.desktop.meta_too_large"
  | "local.client.desktop.sandboxed_package"
  | "local.client.desktop.save_canceled"
  | "local.client.desktop.sign_purpose_mismatch"
  | "local.client.desktop.update_bad_format"
  | "local.client.desktop.update_bad_signature"
  | "local.client.desktop.update_code_signature"
  | "local.client.desktop.update_hash_mismatch"
  | "local.client.desktop.update_unreachable"
  | "local.client.desktop.update_unsupported"
  | "local.client.desktop.update_wrong_product"
  | "local.client.desktop.view_refused"
  | "local.client.desktop.workspace_unknown"
  | "local.client.env_changed"
  | "local.client.export_choice_required"
  | "local.client.frame_quota"
  | "local.client.history_changed"
  | "local.client.identity_changed"
  | "local.client.integrity_mismatch"
  | "local.client.needs_daemon_update"
  | "local.client.needs_pairing"
  | "local.client.not_coming_up"
  | "local.client.not_persisted"
  | "local.client.offline"
  | "local.client.pairing_abandoned"
  | "local.client.pairing_abandoned/identity_changed"
  | "local.client.pairing_abandoned/link_fp_mismatch"
  | "local.client.pairing_abandoned/nonce_changed"
  | "local.client.pairing_refused"
  | "local.client.pairing_waiting"
  | "local.client.request_too_large"
  | "local.client.resend_window_passed"
  | "local.client.scope_denied"
  | "local.client.scope_removed"
  | "local.client.storage_full"
  | "local.client.stream_broken"
  | "local.client.tier_insufficient"
  | "local.client.tls_mismatch"
  | "local.client.too_many_subscriptions"
  | "local.generic"
  | "local.threads.conflict"
  | "local.threads.invalid"
  | "local.web.a2hs_ios"
  | "local.web.already_paired"
  | "local.web.camera_unavailable"
  | "local.web.catalog_changed"
  | "local.web.crypto_unavailable"
  | "local.web.insecure_context"
  | "local.web.ios_two_devices"
  | "local.web.key_unusable"
  | "local.web.maybe_lost"
  | "local.web.origin_mismatch"
  | "local.web.pair_bad_code"
  | "local.web.pair_busy"
  | "local.web.pair_other_origin"
  | "local.web.push_denied"
  | "local.web.push_disabled_by_daemon"
  | "local.web.push_disabled_by_daemon/key_unavailable"
  | "local.web.push_endpoint_rejected"
  | "local.web.push_failed"
  | "local.web.push_needs_home_screen"
  | "local.web.push_notification"
  | "local.web.push_unsupported"
  | "local.web.reload_pending"
  | "local.web.share_own_device"
  | "local.web.share_unavailable"
  | "local.web.storage_unavailable"
  | "local.web.unsupported"
  | "notice.adapter.acp.client_method_refused"
  | "notice.adapter.acp.mcp_transport_unsupported"
  | "notice.adapter.acp.mcp_unverified"
  | "notice.adapter.acp.native_mode"
  | "notice.adapter.acp.no_once_option"
  | "notice.adapter.acp.question_declined"
  | "notice.adapter.acp.question_declined/invalid_answer"
  | "notice.adapter.acp.question_declined/url_mode"
  | "notice.adapter.activity_unrecorded"
  | "notice.adapter.claude_code.config_not_applied"
  | "notice.adapter.claude_code.mcp_server_failed"
  | "notice.adapter.codex.elicitation_declined"
  | "notice.adapter.codex.mcp_server_failed"
  | "notice.adapter.codex.server_request_rejected"
  | "notice.adapter.event_dropped"
  | "notice.adapter.events_after_close"
  | "notice.adapter.flood"
  | "notice.adapter.opencode.events_missed"
  | "notice.adapter.opencode.form_unsupported"
  | "notice.adapter.opencode.mcp_server_failed"
  | "notice.adapter.pi.input_mutated"
  | "notice.adapter.pi.interject_dropped"
  | "notice.adapter.pi.mcp_server_failed"
  | "notice.adapter.pi.mcp_server_failed/register"
  | "notice.adapter.pi.ui_request_declined"
  | "notice.adapter.recording"
  | "notice.agents.mcp_unattached"
  | "notice.agents.reply_delivered"
  | "notice.agents.stopped"
  | "notice.agents.token_limit"
  | "notice.agents.wake_skipped"
  | "notice.agents.wake_skipped/limit"
  | "notice.agents.wake_skipped/tokens"
  | "notice.binding.cap_downgraded"
  | "notice.binding.native_session_ahead"
  | "notice.binding.native_session_replaced"
  | "notice.binding.native_session_replaced/corrupt"
  | "notice.binding.native_session_replaced/diverged"
  | "notice.binding.native_session_replaced/gone"
  | "notice.binding.reattach_unverifiable"
  | "notice.context.nothing_to_compact"
  | "notice.context.silent_truncation"
  | "notice.context.summary_truncated"
  | "notice.conv.imported"
  | "notice.cred.revoke_unconfirmed"
  | "notice.cred.storage_retired"
  | "notice.daemon.crash_suspect"
  | "notice.exec.login_env_unavailable"
  | "notice.ext.command_not_expanded"
  | "notice.ext.config_invalid"
  | "notice.ext.hook_continue_limit"
  | "notice.ext.hook_failed"
  | "notice.ext.hook_failed/spawn_failed"
  | "notice.ext.hook_failed/timeout"
  | "notice.ext.repo_config_skipped"
  | "notice.generic.error"
  | "notice.generic.info"
  | "notice.generic.warn"
  | "notice.git.filters_skipped"
  | "notice.git.lock_left"
  | "notice.git.worktree_orphans"
  | "notice.handoff.native_restart"
  | "notice.handoff.recall_unattached"
  | "notice.kernel.calls_dropped"
  | "notice.kernel.replay_dropped"
  | "notice.mcp.tools_changed"
  | "notice.pack.pin_unavailable"
  | "notice.pack.rejected"
  | "notice.pair.attempts_exhausted"
  | "notice.policy.degraded"
  | "notice.project.scratch_kept"
  | "notice.question.undelivered"
  | "notice.remote.forwarding_seen"
  | "notice.remote.identity_replaced"
  | "notice.repo_config.key_ignored"
  | "notice.sandbox.selfcheck_failed"
  | "notice.sandbox.setting_ignored"
  | "notice.setting.constraint_fallback"
  | "notice.setting.startup_key_ignored"
  | "notice.setting.value_ignored"
  | "notice.store.full"
  | "notice.store.workspace_db_reset"
  | "notice.turn.auto_turn_skipped"
  | "notice.turn.effort_ignored"
  | "notice.turn.end_unsettled"
  | "notice.turn.model_override_ignored"
  | "notice.turn.model_override_ignored/binding_kind"
  | "notice.turn.model_override_ignored/unsupported"
  | "notice.upgrade.download_rejected"
  | "notice.upgrade.download_rejected/bad_signature"
  | "notice.upgrade.download_rejected/incompatible"
  | "notice.upgrade.download_rejected/selfcheck_failed"
  | "notice.upgrade.download_rejected/selfcheck_mismatch"
  | "notice.upgrade.download_rejected/slot_conflict"
  | "notice.upgrade.download_rejected/too_new"
  | "notice.upgrade.download_rejected/wrong_target"
  | "notice.workspace.baseline_failed"
  | "notice.workspace.baseline_failed/io"
  | "notice.workspace.baseline_failed/no_space"
  | "notice.workspace.baseline_failed/too_large"
  | "notice.workspace.baseline_failed/too_many_entries"
  | "notice.workspace.protected_changed"
  | "notice.workspace.rolled_back"
  | "notice.workspace.root_missing"
  | "notice.workspace.worktree_dir_left"
  | "notice.workspace.worktree_kept"
  | "notice.workspace.worktree_kept/child_deleted"
  | "notice.workspace.worktree_kept/child_discarded"
  | "notice.workspace.worktree_kept/conv_gone"
  | "notice.workspace.worktree_kept/relocated"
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
  | "say.addp.creates_at"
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
  | "say.addp.signed_in"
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
  | "say.agent.breadcrumb"
  | "say.agent.card_ask_again"
  | "say.agent.card_at"
  | "say.agent.card_delegate"
  | "say.agent.changes_incomplete"
  | "say.agent.child_method_unavailable.handoff"
  | "say.agent.child_method_unavailable.policy"
  | "say.agent.child_method_unavailable.relocate"
  | "say.agent.child_method_unavailable.remove"
  | "say.agent.child_method_unavailable.rewind"
  | "say.agent.delegate_account"
  | "say.agent.delegate_scope_default"
  | "say.agent.delete_family"
  | "say.agent.detached"
  | "say.agent.direct_talk_note"
  | "say.agent.handoff_with_background"
  | "say.agent.interrupted_restart"
  | "say.agent.own_copy"
  | "say.agent.status_open"
  | "say.agent.status_queued"
  | "say.agent.status_running"
  | "say.agent.status_waiting_agents"
  | "say.agent.status_waiting_you"
  | "say.agent.waiting_n"
  | "say.agent.woke_parent"
  | "say.agents.active"
  | "say.agents.asks"
  | "say.agents.asks_you"
  | "say.agents.brief"
  | "say.agents.brought"
  | "say.agents.ceiling"
  | "say.agents.ended"
  | "say.agents.from"
  | "say.agents.from_unknown"
  | "say.agents.group.active"
  | "say.agents.group.ended"
  | "say.agents.group.waiting"
  | "say.agents.isolated"
  | "say.agents.more_ended"
  | "say.agents.more_queued"
  | "say.agents.more_replies"
  | "say.agents.native"
  | "say.agents.no_match"
  | "say.agents.none"
  | "say.agents.reply"
  | "say.agents.reply_from"
  | "say.agents.result"
  | "say.agents.steps"
  | "say.agents.title"
  | "say.agents.unfinished"
  | "say.agents.via"
  | "say.agents.wants_run"
  | "say.agents.wants_secret"
  | "say.appr.already_resolved"
  | "say.appr.delivered"
  | "say.appr.delivery_failed"
  | "say.appr.delivery_late"
  | "say.appr.delivery_moot"
  | "say.appr.delivery_pending"
  | "say.appr.deny_at"
  | "say.appr.deny_ends_turn"
  | "say.appr.evidence"
  | "say.appr.from_script"
  | "say.appr.held_connection"
  | "say.appr.high_risk"
  | "say.appr.host_is_egress"
  | "say.appr.its_reason"
  | "say.appr.late_deny_prompt"
  | "say.appr.long_term"
  | "say.appr.need_full_device"
  | "say.appr.no_evidence"
  | "say.appr.note_unsupported"
  | "say.appr.observed_parse"
  | "say.appr.one_call"
  | "say.appr.project_relative"
  | "say.appr.remember_differs"
  | "say.appr.remember_what"
  | "say.appr.rerun_after_allow"
  | "say.appr.rules_not_boundary"
  | "say.appr.subagent_asks"
  | "say.appr.turn_covers_script"
  | "say.appr.unsandboxed"
  | "say.appr.via_grant"
  | "say.appr.via_policy"
  | "say.appr.waits_forever"
  | "say.ask.approval"
  | "say.ask.label"
  | "say.ask.limit"
  | "say.ask.page"
  | "say.ask.plan"
  | "say.ask.question"
  | "say.ask.resets"
  | "say.ask.review"
  | "say.ask.review_plain"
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
  | "say.composer.preset.ask"
  | "say.composer.preset.full_access"
  | "say.composer.preset.unattended"
  | "say.composer.preset.workspace_auto"
  | "say.composer.queue_held"
  | "say.composer.rename_hint"
  | "say.composer.search"
  | "say.composer.stopping"
  | "say.composer.too_long"
  | "say.conn.connected"
  | "say.conn.connecting"
  | "say.conn.draining"
  | "say.conn.frames_off"
  | "say.conn.lagging"
  | "say.conn.local"
  | "say.conn.offline"
  | "say.conn.offline_action"
  | "say.conn.offline_send"
  | "say.conn.preparing"
  | "say.conn.reconnecting"
  | "say.conn.reconnecting_now"
  | "say.conn.remote"
  | "say.conn.resyncing_stream"
  | "say.conn.safe_mode"
  | "say.conn.start_failed"
  | "say.conn.stopping"
  | "say.conv.created_by_agent"
  | "say.conv.created_by_deleted"
  | "say.conv.delete_retained"
  | "say.conv.imported"
  | "say.conv.relocation_boundary"
  | "say.conv.sharing"
  | "say.conv.timers_end_on_restart"
  | "say.conv.timers_pending"
  | "say.conv.tool_mode"
  | "say.conv.tool_mode_next"
  | "say.conv.unbound"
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
  | "say.cred.data_policy.anthropic"
  | "say.cred.data_policy.google"
  | "say.cred.data_policy.openai"
  | "say.cred.data_policy.unknown"
  | "say.cred.host_only"
  | "say.cred.loopback.done"
  | "say.cred.loopback.failed"
  | "say.cred.loopback.not_found"
  | "say.cred.paste_redirect"
  | "say.cred.purge_note"
  | "say.cred.remove_local_only"
  | "say.cred.remove_revoke"
  | "say.cred.storage_file"
  | "say.cred.storage_keychain"
  | "say.ctx.agent_compacted"
  | "say.ctx.auto_off"
  | "say.ctx.not_yet"
  | "say.ctx.observed"
  | "say.ctx.unknown_external"
  | "say.ctx.usage"
  | "say.ctxw.about"
  | "say.ctxw.auto"
  | "say.ctxw.compact_does"
  | "say.ctxw.tip"
  | "say.ctxw.tip_about"
  | "say.ctxw.word"
  | "say.daemon.draining"
  | "say.daemon.prev_crash"
  | "say.daemon.safe_mode"
  | "say.daemon.store_full"
  | "say.desk.ask"
  | "say.desk.ask_detail"
  | "say.desk.closing_does_not_stop"
  | "say.desk.confirm_restart_busy"
  | "say.desk.confirm_synced_home"
  | "say.desk.home_backed_up"
  | "say.desk.no_sandbox"
  | "say.desk.notify_only_while_running"
  | "say.desk.notify_shell.env_changed"
  | "say.desk.notify_shell.identity_changed"
  | "say.desk.notify_shell.install_blocked"
  | "say.desk.notify_shell.tls_mismatch"
  | "say.desk.notify_shell.unresponsive"
  | "say.desk.notify_shell.update_ready"
  | "say.desk.peer_rejected"
  | "say.desk.pending_reload"
  | "say.desk.preview_title"
  | "say.desk.running"
  | "say.desk.sleep_explain"
  | "say.desk.tray_first_close"
  | "say.desk.update_needs_daemon"
  | "say.desk.waiting"
  | "say.desk.warn_other"
  | "say.desk.windows_pairing"
  | "say.desk.wrong_arch"
  | "say.dev.capped"
  | "say.dev.capped_reason"
  | "say.dev.check_code"
  | "say.dev.confirmed_by"
  | "say.dev.expired"
  | "say.dev.expires_minutes"
  | "say.dev.expires_seconds"
  | "say.dev.forget_body"
  | "say.dev.forget_body_local"
  | "say.dev.forget_title"
  | "say.dev.full_access"
  | "say.dev.full_access_off"
  | "say.dev.full_access_on"
  | "say.dev.full_is_shell"
  | "say.dev.full_third_party"
  | "say.dev.idle_after"
  | "say.dev.idle_exit"
  | "say.dev.idle_exit_body"
  | "say.dev.idle_never"
  | "say.dev.invite_row"
  | "say.dev.invites"
  | "say.dev.key_not_hardware"
  | "say.dev.label"
  | "say.dev.list"
  | "say.dev.loopback_only"
  | "say.dev.network_only"
  | "say.dev.never_seen"
  | "say.dev.new_local_device"
  | "say.dev.no_address"
  | "say.dev.none"
  | "say.dev.online"
  | "say.dev.owner"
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
  | "say.dev.revoke_done_1"
  | "say.dev.revoke_done_2"
  | "say.dev.revoke_title"
  | "say.dev.scan"
  | "say.dev.seen"
  | "say.dev.self_reported"
  | "say.dev.tailnet_only"
  | "say.dev.this_device"
  | "say.dev.unknown_device"
  | "say.dev.unnamed"
  | "say.dev.wants"
  | "say.diag.log_level"
  | "say.diag.omitted_scrub"
  | "say.diag.sink_degraded"
  | "say.diff.agent_unaware"
  | "say.diff.ambient"
  | "say.diff.base_baseline"
  | "say.diff.base_commit"
  | "say.diff.base_partial"
  | "say.diff.binary"
  | "say.diff.changed_after_commit"
  | "say.diff.changes_elsewhere"
  | "say.diff.compared"
  | "say.diff.incomplete"
  | "say.diff.interrupted_scan"
  | "say.diff.mixed_owner"
  | "say.diff.mixed_owner_file"
  | "say.diff.not_ended"
  | "say.diff.not_text"
  | "say.diff.protected_path"
  | "say.diff.scope_changed"
  | "say.diff.truncated"
  | "say.diff.unattributed"
  | "say.ev.agent_note"
  | "say.ev.assurance_changed"
  | "say.ev.attempt_error_final"
  | "say.ev.attempt_error_retry"
  | "say.ev.binding_closed_unavailable"
  | "say.ev.binding_opened"
  | "say.ev.binding_resumed"
  | "say.ev.fork_origin"
  | "say.ev.fork_origin_gone"
  | "say.ev.forked"
  | "say.ev.job_ended"
  | "say.ev.policy_set"
  | "say.ev.profile_switched"
  | "say.ev.relocated"
  | "say.ev.relocated_carried"
  | "say.ev.step_failed"
  | "say.ev.unknown"
  | "say.ev.unknown_entry"
  | "say.exe.acp.account"
  | "say.exe.acp.death_unknown"
  | "say.exe.acp.delegate_unverified"
  | "say.exe.acp.limited"
  | "say.exe.acp.login_hint"
  | "say.exe.acp.mcp_unverified"
  | "say.exe.acp.native_adapter"
  | "say.exe.acp.native_mode"
  | "say.exe.acp.no_interject"
  | "say.exe.acp.no_once_option"
  | "say.exe.acp.package_runner"
  | "say.exe.acp.rewind_restart"
  | "say.exe.acp.untrusted"
  | "say.exe.acp.usage_not_reported"
  | "say.exe.acp.version_self_reported"
  | "say.exe.claude_code.account"
  | "say.exe.claude_code.death_unknown"
  | "say.exe.claude_code.login_hint"
  | "say.exe.claude_code.reuses_rules"
  | "say.exe.claude_code.sandbox_after_start"
  | "say.exe.claude_code.ungated"
  | "say.exe.claude_code.usage_partial"
  | "say.exe.codex.background_terminals"
  | "say.exe.codex.death_unknown"
  | "say.exe.codex.login_hint"
  | "say.exe.codex.ungated"
  | "say.exe.installed_by_you"
  | "say.exe.job_uncontrolled"
  | "say.exe.kernel.summary"
  | "say.exe.may_continue_itself"
  | "say.exe.mcp_unavailable"
  | "say.exe.opencode.codemode"
  | "say.exe.opencode.death_unknown"
  | "say.exe.opencode.deny_batch"
  | "say.exe.opencode.login_hint"
  | "say.exe.opencode.loopback_password"
  | "say.exe.opencode.private_store"
  | "say.exe.opencode.repo_config_tools"
  | "say.exe.opencode.ungated"
  | "say.exe.opencode.usage_partial"
  | "say.exe.path_version"
  | "say.exe.pi.account"
  | "say.exe.pi.death_unknown"
  | "say.exe.pi.extension_tool"
  | "say.exe.pi.login_hint"
  | "say.exe.pi.mcp_home_args"
  | "say.exe.pi.repo_trust"
  | "say.exe.pi.ungated"
  | "say.exe.pi.unverified"
  | "say.exe.unverified_version"
  | "say.exe.woke.other"
  | "say.exe.woke.restart"
  | "say.exe.woke.shell"
  | "say.exe.woke.subagent"
  | "say.exe.woke.unknown"
  | "say.exec.account"
  | "say.exec.added"
  | "say.exec.checked"
  | "say.exec.checking"
  | "say.exec.copied"
  | "say.exec.forget_body"
  | "say.exec.forget_title"
  | "say.exec.found"
  | "say.exec.models"
  | "say.exec.none"
  | "say.exec.none_ready"
  | "say.exec.program"
  | "say.exec.signin.cancelled"
  | "say.exec.signin.code"
  | "say.exec.signin.done"
  | "say.exec.signin.expired"
  | "say.exec.signin.failed"
  | "say.exec.signin.open"
  | "say.exec.signin.starting"
  | "say.exec.signin.verifying"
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
  | "say.exec.version"
  | "say.export.masked_best_effort"
  | "say.export.v2_old_reader"
  | "say.export.with_children"
  | "say.file.denied"
  | "say.file.ignored"
  | "say.file.lossy"
  | "say.file.no_redaction"
  | "say.file.not_previewable"
  | "say.file.open_remote_disabled"
  | "say.fork.files_now"
  | "say.fork.no_policy_grants"
  | "say.frame.attention"
  | "say.frame.navigation"
  | "say.git.check_repo"
  | "say.git.env_ignored"
  | "say.git.no_hooks"
  | "say.git.no_signing"
  | "say.git.setup_failed"
  | "say.git.setup_interrupted"
  | "say.git.setup_running"
  | "say.git.setup_skipped.delegated"
  | "say.git.setup_skipped.rebuilt"
  | "say.git.setup_skipped.tier"
  | "say.git.unavailable"
  | "say.git.worktree_from_commit"
  | "say.grant.conv_removed"
  | "say.grant.expires_unused"
  | "say.grant.expires_unused_at"
  | "say.grant.last_used_approx"
  | "say.grant.min_assurance"
  | "say.grant.suspended"
  | "say.handoff.agent_sandbox"
  | "say.handoff.assurance_lower"
  | "say.handoff.card"
  | "say.handoff.children_continue"
  | "say.handoff.delivery_pending"
  | "say.handoff.estimate"
  | "say.handoff.fewer_protections"
  | "say.handoff.goes_with_next_input"
  | "say.handoff.inject_failed"
  | "say.handoff.interrupt_first"
  | "say.handoff.maybe_twice"
  | "say.handoff.note"
  | "say.handoff.notes_budget"
  | "say.handoff.package"
  | "say.handoff.preparing_summary"
  | "say.handoff.proceed.task_unavailable"
  | "say.handoff.proceed.window_too_small"
  | "say.handoff.quotes_masked"
  | "say.handoff.remaining_jobs"
  | "say.handoff.reply_in_progress"
  | "say.handoff.repo_hooks_now"
  | "say.handoff.size"
  | "say.handoff.switch_hint"
  | "say.handoff.switch_pending"
  | "say.handoff.switch_title"
  | "say.handoff.tier_auto"
  | "say.handoff.updated_summary"
  | "say.home.conversation"
  | "say.home.navigation_hint"
  | "say.home.nothing"
  | "say.home.title"
  | "say.hook.not_boundary"
  | "say.import.child_missing"
  | "say.import.foreign_id"
  | "say.input.attachment_too_large"
  | "say.input.gave_up"
  | "say.input.interject_unsupported"
  | "say.input.invokes_skill"
  | "say.input.outbox_confirm"
  | "say.input.outbox_pending"
  | "say.input.outbox_volatile"
  | "say.input.sending"
  | "say.input.unconfirmed"
  | "say.interject.converted"
  | "say.interject.seen_late"
  | "say.interject.unconfirmed_seen"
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
  | "say.list.card.approvals"
  | "say.list.card.created"
  | "say.list.card.directory"
  | "say.list.card.executor"
  | "say.list.card.policy"
  | "say.list.card.questions"
  | "say.list.card.unread"
  | "say.list.card.worktree"
  | "say.list.count"
  | "say.list.decide"
  | "say.list.failed"
  | "say.list.loading"
  | "say.list.mark.agents"
  | "say.list.mark.archived"
  | "say.list.mark.damaged"
  | "say.list.mark.frozen"
  | "say.list.mark.imported"
  | "say.list.mark.jobs"
  | "say.list.mark.missing"
  | "say.list.mark.queued"
  | "say.list.mark.timers"
  | "say.list.no_match"
  | "say.list.phrase_pair"
  | "say.list.pinned"
  | "say.list.project_in_use"
  | "say.list.remove.body"
  | "say.list.remove.running"
  | "say.list.remove.title"
  | "say.list.rename_project"
  | "say.list.rename_title"
  | "say.list.running"
  | "say.list.search_label"
  | "say.list.signal.asks"
  | "say.list.signal.busy"
  | "say.list.signal.error"
  | "say.list.state.approval"
  | "say.list.state.blocked"
  | "say.list.state.done"
  | "say.list.state.failed"
  | "say.list.state.held"
  | "say.list.state.interrupted"
  | "say.list.state.question"
  | "say.list.state.running"
  | "say.list.state.stopping"
  | "say.list.state.unbound"
  | "say.list.state.waiting_agents"
  | "say.list.untitled"
  | "say.look.base_theme.kraka"
  | "say.look.base_theme.neutral"
  | "say.look.base_theme.paper"
  | "say.look.base_theme.slate"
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
  | "say.look.theme.kinds.base"
  | "say.look.theme.kinds.saved"
  | "say.look.theme.kinds.tweakcn"
  | "say.look.theme.name"
  | "say.look.theme.no_match"
  | "say.look.theme.remove_hint"
  | "say.look.theme.remove_hint_current"
  | "say.look.theme.remove_title"
  | "say.look.theme.rename_title"
  | "say.look.theme.search"
  | "say.look.theme.title"
  | "say.look.transparency.advanced"
  | "say.look.transparency.advanced_hint.mac"
  | "say.look.transparency.advanced_hint.other"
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
  | "say.look.transparency.description"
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
  | "say.look.typography.advanced_hint"
  | "say.look.typography.code"
  | "say.look.typography.code_font"
  | "say.look.typography.code_font_hint"
  | "say.look.typography.content_font"
  | "say.look.typography.content_font_hint"
  | "say.look.typography.densities.comfortable"
  | "say.look.typography.densities.compact"
  | "say.look.typography.density"
  | "say.look.typography.density_hint"
  | "say.look.typography.description"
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
  | "say.look.typography.roles.subheading"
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
  | "say.look.wallpaper.advanced_hint"
  | "say.look.wallpaper.assignment"
  | "say.look.wallpaper.blur"
  | "say.look.wallpaper.blur_hint"
  | "say.look.wallpaper.clear_hint"
  | "say.look.wallpaper.clear_title"
  | "say.look.wallpaper.description"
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
  | "say.mcp.issuer_host"
  | "say.mcp.not_sandboxed"
  | "say.mcp.ready_last"
  | "say.mcp.redirect_uri"
  | "say.mcp.tools_changed_grants"
  | "say.memory.untrusted"
  | "say.model.chat_only"
  | "say.model.context_too_large"
  | "say.model.differs_from_preview"
  | "say.model.effort_dropped"
  | "say.model.listed_value"
  | "say.model.plan_blocked"
  | "say.model.unverified"
  | "say.model.user_facts"
  | "say.new.no_project"
  | "say.new.nothing_available"
  | "say.new.preselect_first_use"
  | "say.new.preselect_last"
  | "say.new.restricted_executor"
  | "say.new.version_known_issues"
  | "say.new.version_untested"
  | "say.notice.adapter.api_key_inject"
  | "say.notice.mcp.proxy"
  | "say.notice.net.upstream_proxy"
  | "say.notice.policy.default_preset"
  | "say.notice.provider.base_url"
  | "say.notice.provider.extra_headers"
  | "say.notice.provider.insecure_http"
  | "say.notice.provider.proxy"
  | "say.notice.push.endpoint_hosts"
  | "say.notice.quota.agent_credential"
  | "say.notice.remote.enable"
  | "say.notice.sandbox.widen"
  | "say.notice.update.proxy"
  | "say.notify.blocked"
  | "say.notify.choice"
  | "say.notify.denied"
  | "say.notify.description"
  | "say.notify.hint"
  | "say.notify.mode.banner"
  | "say.notify.mode.both"
  | "say.notify.mode.off"
  | "say.notify.mode.sound"
  | "say.notify.prev_crash"
  | "say.notify.test_body"
  | "say.notify.title"
  | "say.notify.turn_end.completed"
  | "say.notify.turn_end.failed"
  | "say.notify.turn_end.interrupted"
  | "say.notify.unsupported"
  | "say.notify.waiting"
  | "say.obs.approvals.after_own_rules"
  | "say.obs.approvals.emulated"
  | "say.obs.approvals.none"
  | "say.obs.approvals.policy_engine"
  | "say.obs.approvals.sandbox_escapes"
  | "say.obs.assurance.gate"
  | "say.obs.assurance.none"
  | "say.obs.assurance.os_executor"
  | "say.obs.assurance.os_kraka"
  | "say.obs.degraded"
  | "say.obs.managed_worktree"
  | "say.obs.observed"
  | "say.obs.observed_explain"
  | "say.obs.policy_adjusted"
  | "say.obs.policy_unavailable"
  | "say.obs.shared_dir"
  | "say.obs.unenforced.fs_scope"
  | "say.obs.unenforced.net_mode"
  | "say.obs.ungated_unknown"
  | "say.obs.unknown"
  | "say.pair.claim_refused"
  | "say.pair.code_mismatch"
  | "say.pair.ended.confirmed"
  | "say.pair.ended.exhausted"
  | "say.pair.ended.expired"
  | "say.pair.ended.rejected"
  | "say.pair.no_camera"
  | "say.pair.peer_unverified"
  | "say.pair.sas_show"
  | "say.pair.state_waiting_claim"
  | "say.pair.state_waiting_you"
  | "say.pair.web.code"
  | "say.pair.web.environment"
  | "say.pair.web.identify"
  | "say.pair.web.key"
  | "say.pair.web.link"
  | "say.pair.web.no_invite"
  | "say.pair.web.request"
  | "say.pair.web.step.approve"
  | "say.pair.web.step.identify"
  | "say.pair.web.step.request"
  | "say.pair.web.stopped"
  | "say.pair.web.title"
  | "say.pair.withheld"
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
  | "say.park.call_not_started"
  | "say.park.call_start_unseen"
  | "say.park.call_started_unknown"
  | "say.park.code_resumable"
  | "say.park.continue_explain"
  | "say.park.continue_unavailable"
  | "say.park.diff_is_evidence"
  | "say.park.diff_pending"
  | "say.park.failed_no_continue"
  | "say.park.jobs_ended"
  | "say.park.no_auto"
  | "say.park.queue_held"
  | "say.park.retry_explain"
  | "say.park.rewind_explain"
  | "say.park.step_accepted"
  | "say.park.step_not_sent"
  | "say.park.step_unknown"
  | "say.park.subagents"
  | "say.park.title_failed"
  | "say.park.title_interrupted"
  | "say.park.unknown_result"
  | "say.park.waits_voided"
  | "say.place.cleaned"
  | "say.place.config_pending"
  | "say.place.dir"
  | "say.place.primary"
  | "say.place.worktree"
  | "say.plat.hint.arch"
  | "say.plat.hint.kernel_too_old"
  | "say.plat.hint.no_namespaces"
  | "say.plat.hint.syscalls_blocked"
  | "say.plat.hint.userns_apparmor"
  | "say.plat.hint.userns_disabled"
  | "say.plat.linux.denial_maybe"
  | "say.plat.linux.placeholders"
  | "say.plat.macos.denyread_sockets"
  | "say.plat.macos.no_local_ports"
  | "say.plat.macos.tls_trust"
  | "say.plat.macos.tmp_sockets"
  | "say.plat.macos.unsupported_in_sandbox"
  | "say.plat.sandbox_missing"
  | "say.plat.windows.limits"
  | "say.plat.windows.no_sandbox"
  | "say.poai.first_login"
  | "say.poai.using_plan"
  | "say.policy.full_access_warn"
  | "say.policy.preset.ask"
  | "say.policy.preset.full_access"
  | "say.policy.preset.unattended"
  | "say.policy.preset.workspace_auto"
  | "say.port.allow_any_request"
  | "say.port.allow_port_not_program"
  | "say.port.devserver_sandboxed"
  | "say.port.static_only"
  | "say.power.description"
  | "say.power.keep_awake"
  | "say.power.keep_awake_hint"
  | "say.power.title"
  | "say.progress.checkpoint"
  | "say.progress.compacting"
  | "say.progress.quiet"
  | "say.progress.retry_wait"
  | "say.project.cleanup_note"
  | "say.project.confirmed_digests"
  | "say.project.none"
  | "say.project.remove_body"
  | "say.project.remove_confirm"
  | "say.project.remove_counting"
  | "say.project.remove_title"
  | "say.project.rename_hint"
  | "say.project.scratch_delete"
  | "say.project.scratch_note"
  | "say.push.notes"
  | "say.q.cut"
  | "say.q.unanswered_items"
  | "say.q.undelivered"
  | "say.queue.count"
  | "say.queue.held"
  | "say.queue.held_new_input_runs"
  | "say.queue.paused"
  | "say.quota.about"
  | "say.quota.balance"
  | "say.quota.failed"
  | "say.quota.left"
  | "say.quota.none"
  | "say.quota.refresh"
  | "say.quota.remaining"
  | "say.quota.reported"
  | "say.quota.resets"
  | "say.quota.risk"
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
  | "say.rbk.agent_unaware"
  | "say.rbk.agents"
  | "say.rbk.blocks_turns"
  | "say.rbk.cancelled"
  | "say.rbk.class_clean"
  | "say.rbk.class_conflict"
  | "say.rbk.class_mixed"
  | "say.rbk.class_uncovered"
  | "say.rbk.copy_name"
  | "say.rbk.coverage_gap"
  | "say.rbk.db_reset_check"
  | "say.rbk.done"
  | "say.rbk.done_conflicts"
  | "say.rbk.gap"
  | "say.rbk.git_untouched"
  | "say.rbk.not_covered"
  | "say.rbk.nothing"
  | "say.rbk.separate_copy"
  | "say.rbk.stalled"
  | "say.rbk.stalled_restart"
  | "say.rbk.turns"
  | "say.rbk.warn.baseline_not_ready"
  | "say.rbk.warn.coverage_gap"
  | "say.rbk.warn.deps_manifest_touched"
  | "say.rbk.warn.git_state_not_restored"
  | "say.rbk.warn.interrupted_paths"
  | "say.rbk.warn.other_writers"
  | "say.rbk.warn.scope_differs"
  | "say.rbk.warn.separate_copies"
  | "say.rbk.warn.subagent_changes"
  | "say.rbk.warn.uncovered_paths"
  | "say.rbk.warn.unknown"
  | "say.rbk.warn.workspace_busy"
  | "say.rbk.workspace_confirm"
  | "say.recent.adding"
  | "say.recent.title"
  | "say.redact.copies"
  | "say.redact.forks_keep_summary"
  | "say.redact.handoffs"
  | "say.redact.not_everywhere"
  | "say.relocate.agent_handoff"
  | "say.relocate.boundary"
  | "say.relocate.carried"
  | "say.relocate.carry_option"
  | "say.relocate.children"
  | "say.relocate.children_stay"
  | "say.relocate.files_stay"
  | "say.relocate.interrupt_first"
  | "say.relocate.kernel_lossless"
  | "say.relocate.left"
  | "say.relocate.no_target"
  | "say.remote.daemon_cert"
  | "say.remote.listening_cert_issue"
  | "say.remote.secret_via_third_party"
  | "say.remote.termination_is_declaration"
  | "say.remote.third_party"
  | "say.remote.wildcard"
  | "say.repo.ahead"
  | "say.repo.barrier.detached"
  | "say.repo.barrier.none"
  | "say.repo.barrier.shared"
  | "say.repo.base_search"
  | "say.repo.branch_busy"
  | "say.repo.branch_current"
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
  | "say.repo.empty.branch"
  | "say.repo.empty.round"
  | "say.repo.empty.working"
  | "say.repo.files"
  | "say.repo.heading.branch"
  | "say.repo.heading.round"
  | "say.repo.heading.working"
  | "say.repo.link_placeholder"
  | "say.repo.message"
  | "say.repo.no_branches"
  | "say.repo.no_checks"
  | "say.repo.no_pulls"
  | "say.repo.none"
  | "say.repo.panel"
  | "say.repo.pr_body"
  | "say.repo.pr_title"
  | "say.repo.publish_failed"
  | "say.repo.publishing"
  | "say.repo.pull.closed"
  | "say.repo.pull.draft"
  | "say.repo.pull.merged"
  | "say.repo.pull.open"
  | "say.repo.pull.unknown"
  | "say.repo.scope.branch"
  | "say.repo.scope.round"
  | "say.repo.scope.working"
  | "say.repo.scope_base"
  | "say.repo.selected"
  | "say.repo.signal.behind"
  | "say.repo.signal.dirty"
  | "say.repo.signal.idle"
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
  | "say.review.card"
  | "say.review.choose_conv"
  | "say.review.draft_local"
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
  | "say.search.lagging"
  | "say.sec.admins"
  | "say.sec.daemon_compromised"
  | "say.sec.data_unencrypted"
  | "say.sec.injection"
  | "say.sec.same_user"
  | "say.set.conversation_ops"
  | "say.set.devices"
  | "say.set.executors"
  | "say.set.general"
  | "say.set.ignored_small_files"
  | "say.set.looks_like_secret"
  | "say.set.net_local_services"
  | "say.set.notice_text_missing"
  | "say.set.page.about"
  | "say.set.page.appearance"
  | "say.set.page.devices"
  | "say.set.page.executors"
  | "say.set.page.general"
  | "say.set.page.keys"
  | "say.set.page.usage"
  | "say.set.pi_user_extensions"
  | "say.set.quit"
  | "say.set.quit.ask"
  | "say.set.quit.keep"
  | "say.set.quit.stop"
  | "say.set.region"
  | "say.set.region_description"
  | "say.set.running_default"
  | "say.set.sandbox_item_ignored"
  | "say.set.save_error"
  | "say.set.search"
  | "say.set.search_none"
  | "say.set.timers_max_pending"
  | "say.set.title"
  | "say.set.tool_mode"
  | "say.set.tool_mode_auto"
  | "say.set.tool_mode_auto_explain"
  | "say.set.tool_mode_cache_miss"
  | "say.set.tool_mode_code_only_explain"
  | "say.set.tool_mode_direct_explain"
  | "say.set.tool_mode_kernel_only"
  | "say.set.tool_mode_mixed_explain"
  | "say.set.tool_mode_next_turn"
  | "say.set.windows_isolation_off"
  | "say.share.future_content"
  | "say.share.link_once"
  | "say.share.not_redacted"
  | "say.share.reach"
  | "say.share.scan_best_effort"
  | "say.share.scan_failed"
  | "say.share.subagents_hidden"
  | "say.share.third_party_sees"
  | "say.share.until_opened"
  | "say.share.viewer_banner"
  | "say.start.base"
  | "say.start.build_in"
  | "say.start.executors"
  | "say.start.in_use"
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
  | "say.term.close_ends_all"
  | "say.term.kraka_unavailable"
  | "say.term.reopened"
  | "say.term.resize_differs"
  | "say.term.scrollback"
  | "say.term.windows_limits"
  | "say.threads.archived"
  | "say.threads.archived_empty"
  | "say.threads.badge.answer"
  | "say.threads.badge.approval"
  | "say.threads.badge.check"
  | "say.threads.badge.failure"
  | "say.threads.badge.plan"
  | "say.threads.badge.preparation"
  | "say.threads.badge.quota"
  | "say.threads.badge.unknown"
  | "say.threads.badge.wait"
  | "say.threads.badge.work"
  | "say.threads.card.branch"
  | "say.threads.card.project"
  | "say.threads.clear"
  | "say.threads.clear_working"
  | "say.threads.partial"
  | "say.threads.reason.busy"
  | "say.threads.reason.outdated"
  | "say.threads.reason.permission"
  | "say.threads.rounds"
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
  | "say.tier.capped_by_entry"
  | "say.tier.conv_not_enforced_assurance"
  | "say.tier.conv_not_enforced_full_access"
  | "say.tier.need_full"
  | "say.tier.need_local"
  | "say.tier.need_restricted"
  | "say.tier.worktree_dirty"
  | "say.time.at"
  | "say.time.days"
  | "say.time.hours"
  | "say.time.minutes"
  | "say.time.now"
  | "say.tl.agent_says"
  | "say.tl.anomaly"
  | "say.tl.answer_placeholder"
  | "say.tl.arguments"
  | "say.tl.attachment"
  | "say.tl.batch"
  | "say.tl.blob_gone"
  | "say.tl.blob_hash_mismatch"
  | "say.tl.callout.caution"
  | "say.tl.callout.danger"
  | "say.tl.callout.details"
  | "say.tl.callout.important"
  | "say.tl.callout.info"
  | "say.tl.callout.note"
  | "say.tl.callout.tip"
  | "say.tl.callout.warning"
  | "say.tl.cause.agent_input"
  | "say.tl.cause.agent_input_deleted"
  | "say.tl.cause.compact"
  | "say.tl.cause.continue"
  | "say.tl.cause.fork_input"
  | "say.tl.cause.from_parent_agent"
  | "say.tl.cause.from_you_at"
  | "say.tl.cause.interject_overflow"
  | "say.tl.cause.job_ended"
  | "say.tl.cause.model_switch"
  | "say.tl.cause.spontaneous"
  | "say.tl.cause.subagent_reply"
  | "say.tl.cause.timer"
  | "say.tl.cause.unknown"
  | "say.tl.changed_files"
  | "say.tl.child.cancelled"
  | "say.tl.child.completed"
  | "say.tl.child.failed"
  | "say.tl.child.queued"
  | "say.tl.child.waiting"
  | "say.tl.child.working"
  | "say.tl.code"
  | "say.tl.compacted_kernel"
  | "say.tl.compacted_observed"
  | "say.tl.composing"
  | "say.tl.context_note"
  | "say.tl.copied"
  | "say.tl.copy"
  | "say.tl.delegation_note"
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
  | "say.tl.editing_queued"
  | "say.tl.elapsed"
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
  | "say.tl.fallback_english"
  | "say.tl.fresh"
  | "say.tl.from_restricted_device"
  | "say.tl.hook"
  | "say.tl.image"
  | "say.tl.image_blocked"
  | "say.tl.inherited_block"
  | "say.tl.inherited_turns"
  | "say.tl.inspect_approximate"
  | "say.tl.inspect_current"
  | "say.tl.inspect_external"
  | "say.tl.inspect_mismatch"
  | "say.tl.label"
  | "say.tl.late"
  | "say.tl.link_blocked"
  | "say.tl.loading"
  | "say.tl.loading_older"
  | "say.tl.malformed"
  | "say.tl.mark.cleared"
  | "say.tl.mark.compact_failed"
  | "say.tl.mark.compacted"
  | "say.tl.mark.compacting"
  | "say.tl.mark.forked"
  | "say.tl.mark.switched"
  | "say.tl.milliseconds"
  | "say.tl.minutes_seconds"
  | "say.tl.more_files"
  | "say.tl.more_work"
  | "say.tl.native_subagent"
  | "say.tl.no_output"
  | "say.tl.not_in_context"
  | "say.tl.note_back"
  | "say.tl.note_ref"
  | "say.tl.notes"
  | "say.tl.observed"
  | "say.tl.opaque"
  | "say.tl.opaque_unknown_size"
  | "say.tl.output"
  | "say.tl.pending_above"
  | "say.tl.pending_below"
  | "say.tl.plan_progress"
  | "say.tl.queued"
  | "say.tl.reasoning_hidden"
  | "say.tl.redacted"
  | "say.tl.refusal"
  | "say.tl.request.answered"
  | "say.tl.request.approved"
  | "say.tl.request.command"
  | "say.tl.request.declined"
  | "say.tl.request.expired"
  | "say.tl.request.file"
  | "say.tl.request.other"
  | "say.tl.request.secret"
  | "say.tl.request.secret_saved"
  | "say.tl.result"
  | "say.tl.revert_body"
  | "say.tl.revert_files_hint"
  | "say.tl.revert_title"
  | "say.tl.revert_turns"
  | "say.tl.rewind"
  | "say.tl.rewind_conflicts"
  | "say.tl.rewind_native_failed"
  | "say.tl.rewind_native_restart"
  | "say.tl.rewound_turns"
  | "say.tl.saving_previous_turn"
  | "say.tl.seconds"
  | "say.tl.sending"
  | "say.tl.show_less"
  | "say.tl.show_more"
  | "say.tl.skipped_entries"
  | "say.tl.sources"
  | "say.tl.start"
  | "say.tl.steer"
  | "say.tl.steer_pending"
  | "say.tl.steps"
  | "say.tl.steps_denied"
  | "say.tl.steps_failed"
  | "say.tl.steps_files"
  | "say.tl.steps_unapproved"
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
  | "say.tl.superseded"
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
  | "say.tl.turn_actions"
  | "say.tl.unfinished"
  | "say.tl.unreadable"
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
  | "say.tool.assurance_derived"
  | "say.tool.authz_approval"
  | "say.tool.authz_executor_self"
  | "say.tool.authz_grant"
  | "say.tool.authz_policy"
  | "say.tool.authz_sandbox"
  | "say.tool.background"
  | "say.tool.code_call_not_redone"
  | "say.tool.code_call_not_started"
  | "say.tool.code_call_reused"
  | "say.tool.code_calls_before"
  | "say.tool.code_calls_now"
  | "say.tool.code_model_sees_output"
  | "say.tool.code_resumed"
  | "say.tool.code_resumes"
  | "say.tool.denied"
  | "say.tool.diff_is_preview"
  | "say.tool.file_changed_elsewhere"
  | "say.tool.file_not_read"
  | "say.tool.files_more"
  | "say.tool.hosted_by_provider"
  | "say.tool.hosted_net_note"
  | "say.tool.ignored_result"
  | "say.tool.incomplete"
  | "say.tool.input_cut"
  | "say.tool.input_invalid"
  | "say.tool.no_live_output"
  | "say.tool.no_preview"
  | "say.tool.not_a_call"
  | "say.tool.output_skipped"
  | "say.tool.output_truncated"
  | "say.tool.patch_partial"
  | "say.tool.plan_rejected"
  | "say.tool.result_cancelled"
  | "say.tool.result_timeout"
  | "say.tool.result_unknown"
  | "say.tool.skipped_denied"
  | "say.tool.unapproved"
  | "say.tool.via_library"
  | "say.trust.banner_project_changed"
  | "say.trust.banner_project_untrusted"
  | "say.trust.cannot.agent_reads_later"
  | "say.trust.cannot.non_config_text"
  | "say.trust.cannot.programs_not_in_digest"
  | "say.trust.cannot.symlinks"
  | "say.trust.cannot.unlisted_paths"
  | "say.trust.compared_with"
  | "say.trust.diff_added"
  | "say.trust.diff_changed"
  | "say.trust.diff_removed"
  | "say.trust.hooks_unrestricted"
  | "say.trust.mcp_unsandboxed"
  | "say.trust.memory_untrusted"
  | "say.trust.no_comparable"
  | "say.trust.project_scope"
  | "say.trust.skipped_this_turn"
  | "say.trust.tool_descriptions"
  | "say.trust.what_you_trust"
  | "say.turn.agent_working_unseen"
  | "say.turn.plan_mode_agent"
  | "say.turn.ref"
  | "say.turn.stop_sending"
  | "say.turn.stop_unconfirmed"
  | "say.turn.stopping"
  | "say.upg.irreversible"
  | "say.upg.rolled_back"
  | "say.upg.will_interrupt"
  | "say.usage.api_estimate"
  | "say.usage.at_least"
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
  | "say.usage.cost_estimate"
  | "say.usage.cost_partial"
  | "say.usage.cost_reported_by"
  | "say.usage.deleted_conv"
  | "say.usage.estimated"
  | "say.usage.failed"
  | "say.usage.kept_after_delete"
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
  | "say.usage.not_reported"
  | "say.usage.pending"
  | "say.usage.period.day"
  | "say.usage.period.label"
  | "say.usage.period.month"
  | "say.usage.period.quarter"
  | "say.usage.period.week"
  | "say.usage.reported_by"
  | "say.usage.share_cost"
  | "say.usage.share_tokens"
  | "say.usage.subscription_no_money"
  | "say.usage.sum.cached"
  | "say.usage.sum.output"
  | "say.usage.sum.processed"
  | "say.usage.sum.saved"
  | "say.usage.sum.uncached"
  | "say.usage.threads"
  | "say.usage.token_count"
  | "say.usage.total"
  | "say.usage.unknown"
  | "say.usage.unpriced_share"
  | "say.usage.with_agents"
  | "say.ws.baseline_building"
  | "say.ws.baseline_stale"
  | "say.ws.cleaned_rebuild"
  | "say.ws.git_dirty_approx"
  | "say.ws.has_changes"
  | "say.ws.last_conv_delete"
  | "say.ws.no_conversation"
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
  | "why.avail.baseline_not_ready"
  | "why.avail.boundary_passed"
  | "why.avail.coverage_gap"
  | "why.avail.daemon_restart"
  | "why.avail.disabled"
  | "why.avail.error"
  | "why.avail.executor_unconfirmed"
  | "why.avail.expired"
  | "why.avail.failed"
  | "why.avail.inherited"
  | "why.avail.never_ran"
  | "why.avail.no_space"
  | "why.avail.not_ended"
  | "why.avail.not_reported"
  | "why.avail.pending"
  | "why.avail.rewound_with_files"
  | "why.avail.scan_timeout"
  | "why.avail.store_reset"
  | "why.avail.timeout"
  | "why.avail.unavailable"
  | "why.avail.unknown"
  | "why.cleanup.changes"
  | "why.cleanup.in_use"
  | "why.cleanup.unknown"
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
  | "why.exec.no_credential"
  | "why.exec.not_installed"
  | "why.exec.not_logged_in"
  | "why.exec.probe_failed"
  | "why.exec.unknown"
  | "why.exec.version_unsupported"
  | "why.model.endpoint_unreachable"
  | "why.model.needs_login"
  | "why.model.no_credential"
  | "why.model.policy_denied"
  | "why.model.unknown"
  | "why.quota.disabled"
  | "why.quota.expired"
  | "why.quota.not_logged_in"
  | "why.quota.not_observed"
  | "why.quota.not_provided"
  | "why.quota.temporarily_unavailable"
  | "why.quota.unknown";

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
  readonly "act.keys.add_for": "name";
  readonly "act.keys.restore_to": "keys";
  readonly "act.list.new_in": "name";
  readonly "act.look.wallpaper.use": "name";
  readonly "act.menu.about": "name";
  readonly "act.menu.hide": "name";
  readonly "act.menu.look_up": "words";
  readonly "act.menu.quit.mac": "name";
  readonly "act.model.declare_no_tools": "model";
  readonly "act.project.more": "name";
  readonly "act.repo.create_branch": "name";
  readonly "act.repo.pull_behind": "n";
  readonly "act.repo.select_file": "name";
  readonly "act.repo.view_log": "name";
  readonly "act.set.restore_row": "name";
  readonly "act.threads.many": "action" | "n";
  readonly "act.tl.tool.open_link": "host";
  readonly "enum.HandoffLoss.assurance_lower": "d";
  readonly "enum.HandoffLoss.background_job": "n";
  readonly "enum.HandoffLoss.budget_trimmed": "n";
  readonly "enum.HandoffLoss.changed_files_unlisted": "n";
  readonly "enum.HandoffLoss.ext_surfaces": "d" | "n";
  readonly "enum.HandoffLoss.grant_below_assurance": "n";
  readonly "enum.HandoffLoss.input_attachment": "n";
  readonly "enum.HandoffLoss.long_text_truncated": "n";
  readonly "enum.HandoffLoss.native_compaction": "n";
  readonly "enum.HandoffLoss.native_hidden_state": "n";
  readonly "enum.HandoffLoss.policy_adjusted": "d";
  readonly "enum.HandoffLoss.reasoning_text": "n";
  readonly "enum.HandoffLoss.redacted_content": "n";
  readonly "enum.HandoffLoss.signed_reasoning": "n";
  readonly "enum.HandoffLoss.subagent_detail": "n";
  readonly "enum.HandoffLoss.tool_call_structure": "n";
  readonly "enum.HandoffLoss.unknown": "type";
  readonly "enum.HandoffLoss.unresolved_call": "n";
  readonly "err.adapter.answer_failed": "executor";
  readonly "err.adapter.claude_code.usage_limit": "resets_text";
  readonly "err.adapter.compact_failed": "executor";
  readonly "err.adapter.fork_failed": "executor";
  readonly "err.adapter.frame_oversize": "executor";
  readonly "err.adapter.handshake_failed": "executor";
  readonly "err.adapter.handshake_timeout": "executor";
  readonly "err.adapter.inject_failed": "executor";
  readonly "err.adapter.native_aborted": "executor";
  readonly "err.adapter.native_session_busy": "executor";
  readonly "err.adapter.native_session_missing": "executor";
  readonly "err.adapter.not_installed": "executor";
  readonly "err.adapter.not_logged_in": "executor";
  readonly "err.adapter.not_runnable": "executor";
  readonly "err.adapter.panicked": "executor";
  readonly "err.adapter.probe_failed": "executor";
  readonly "err.adapter.protocol_violation": "executor";
  readonly "err.adapter.request_gone": "executor";
  readonly "err.adapter.rewind_failed": "executor";
  readonly "err.adapter.self_start": "executor";
  readonly "err.adapter.submit_rejected": "executor";
  readonly "err.adapter.submit_timeout": "executor";
  readonly "err.adapter.submit_unknown": "executor";
  readonly "err.adapter.transport_closed": "executor";
  readonly "err.adapter.version_unreadable": "executor";
  readonly "err.approval.already_resolved": "by_device" | "decision_text";
  readonly "err.approval.scope_exceeds_max": "max_scope_text";
  readonly "err.auth.daemon_identity_mismatch": "expected_prefix" | "got_prefix";
  readonly "err.auth.throttled": "retry_after_min";
  readonly "err.conv.relocate_incomplete": "cause_text";
  readonly "err.device.key_store_untrusted/link": "path";
  readonly "err.device.key_store_untrusted/lookup_failed": "path";
  readonly "err.device.key_store_untrusted/not_a_dir": "path";
  readonly "err.device.key_store_untrusted/not_owned": "path";
  readonly "err.device.key_store_untrusted/writable_by_others": "path";
  readonly "err.git.unsafe_config": "keys";
  readonly "err.handoff.notes_too_large": "max";
  readonly "err.internal.commit_failed": "ref_text";
  readonly "err.internal.error": "ref_text";
  readonly "err.internal.unmapped_rule": "ref_text";
  readonly "err.mcp.auth_required": "issuer_host";
  readonly "err.net.http_status": "status";
  readonly "err.net.resolve_failed": "host";
  readonly "err.proto.invalid_params": "path";
  readonly "err.proto.method_not_found": "method";
  readonly "err.proto.usage_invalid": "arg";
  readonly "err.proto.version_unsupported": "update_text";
  readonly "err.remote.entrypoint_invalid/listen_conflict": "with";
  readonly "err.remote.env_unknown": "name";
  readonly "err.rollback.item_not_found": "path";
  readonly "err.setting.constraint_violated": "keys_text";
  readonly "err.turn.input_invalid/too_large": "bytes" | "max_bytes";
  readonly "err.turn.queue_full": "max";
  readonly "install.warning.unknown": "code";
  readonly "local.generic": "name";
  readonly "local.web.already_paired": "name";
  readonly "local.web.pair_other_origin": "host";
  readonly "local.web.unsupported": "missing";
  readonly "notice.adapter.acp.client_method_refused": "method";
  readonly "notice.adapter.acp.mcp_transport_unsupported": "server_id";
  readonly "notice.adapter.acp.mcp_unverified": "servers";
  readonly "notice.adapter.acp.native_mode": "mode";
  readonly "notice.adapter.activity_unrecorded": "events";
  readonly "notice.adapter.claude_code.mcp_server_failed": "server_id" | "status";
  readonly "notice.adapter.codex.elicitation_declined": "server_id";
  readonly "notice.adapter.codex.mcp_server_failed": "server_id" | "status";
  readonly "notice.adapter.codex.server_request_rejected": "method";
  readonly "notice.adapter.event_dropped": "name";
  readonly "notice.adapter.events_after_close": "count";
  readonly "notice.adapter.flood": "entries";
  readonly "notice.adapter.opencode.events_missed": "backfilled_text";
  readonly "notice.adapter.opencode.mcp_server_failed": "server_id" | "status";
  readonly "notice.adapter.pi.input_mutated": "tool";
  readonly "notice.adapter.pi.interject_dropped": "count";
  readonly "notice.adapter.pi.mcp_server_failed": "server_id";
  readonly "notice.adapter.pi.mcp_server_failed/register": "server_id";
  readonly "notice.adapter.pi.ui_request_declined": "method";
  readonly "notice.agents.stopped": "turns";
  readonly "notice.agents.token_limit": "limit" | "used";
  readonly "notice.binding.cap_downgraded": "changes_count";
  readonly "notice.context.silent_truncation": "tokens_est" | "tokens_reported";
  readonly "notice.conv.imported": "exported_ts_ms";
  readonly "notice.cred.revoke_unconfirmed": "provider_name";
  readonly "notice.cred.storage_retired": "count";
  readonly "notice.ext.command_not_expanded": "name";
  readonly "notice.ext.config_invalid": "diags_count";
  readonly "notice.ext.hook_continue_limit": "continues" | "hook_id";
  readonly "notice.ext.hook_failed": "hook_id" | "vetoed_text";
  readonly "notice.ext.hook_failed/spawn_failed": "hook_id" | "vetoed_text";
  readonly "notice.ext.hook_failed/timeout": "hook_id" | "vetoed_text";
  readonly "notice.ext.repo_config_skipped": "items";
  readonly "notice.generic.error": "code";
  readonly "notice.generic.info": "code";
  readonly "notice.generic.warn": "code";
  readonly "notice.git.lock_left": "locks_count";
  readonly "notice.git.worktree_orphans": "count";
  readonly "notice.handoff.native_restart": "est_tokens";
  readonly "notice.kernel.calls_dropped": "limit";
  readonly "notice.kernel.replay_dropped": "count";
  readonly "notice.mcp.tools_changed": "added_n" | "changed_n" | "removed_n" | "server_id";
  readonly "notice.pack.pin_unavailable": "pack" | "version";
  readonly "notice.pack.rejected": "pack" | "version";
  readonly "notice.pair.attempts_exhausted": "failures";
  readonly "notice.project.scratch_kept": "root";
  readonly "notice.remote.forwarding_seen": "entrypoint_name" | "header";
  readonly "notice.repo_config.key_ignored": "keys_count" | "path";
  readonly "notice.sandbox.selfcheck_failed": "check";
  readonly "notice.sandbox.setting_ignored": "index" | "key";
  readonly "notice.setting.constraint_fallback": "constraint";
  readonly "notice.setting.startup_key_ignored": "keys_count";
  readonly "notice.setting.value_ignored": "keys_count";
  readonly "notice.turn.effort_ignored": "requested";
  readonly "notice.turn.end_unsettled": "unsettled_batches";
  readonly "notice.upgrade.download_rejected": "version_text";
  readonly "notice.upgrade.download_rejected/bad_signature": "version_text";
  readonly "notice.upgrade.download_rejected/incompatible": "version_text";
  readonly "notice.upgrade.download_rejected/selfcheck_failed": "version_text";
  readonly "notice.upgrade.download_rejected/selfcheck_mismatch": "version_text";
  readonly "notice.upgrade.download_rejected/slot_conflict": "version_text";
  readonly "notice.upgrade.download_rejected/too_new": "version_text";
  readonly "notice.upgrade.download_rejected/wrong_target": "version_text";
  readonly "notice.workspace.protected_changed": "paths_count";
  readonly "notice.workspace.rolled_back": "conflicts" | "items";
  readonly "notice.workspace.root_missing": "workspace_name";
  readonly "notice.workspace.worktree_dir_left": "root";
  readonly "notice.workspace.worktree_kept": "branch" | "commits" | "root" | "uncommitted";
  readonly "notice.workspace.worktree_kept/child_deleted": "branch" | "name" | "root";
  readonly "notice.workspace.worktree_kept/child_discarded": "branch" | "name" | "root";
  readonly "notice.workspace.worktree_kept/conv_gone": "branch" | "root";
  readonly "notice.workspace.worktree_kept/relocated": "branch" | "root";
  readonly "say.addp.adding": "name";
  readonly "say.addp.branch": "name";
  readonly "say.addp.creates": "base" | "folders";
  readonly "say.addp.creates_at": "path";
  readonly "say.addp.in_folder": "path";
  readonly "say.addp.relation.contains": "names";
  readonly "say.addp.relation.inside": "names";
  readonly "say.addp.signed_in": "login";
  readonly "say.addp.target": "path";
  readonly "say.agent.breadcrumb": "executor" | "name" | "parent_title";
  readonly "say.agent.card_ask_again": "name";
  readonly "say.agent.card_at": "executor";
  readonly "say.agent.card_delegate": "executor" | "model" | "name";
  readonly "say.agent.delegate_account": "account";
  readonly "say.agent.delegate_scope_default": "executor";
  readonly "say.agent.delete_family": "n";
  readonly "say.agent.handoff_with_background": "n";
  readonly "say.agent.status_waiting_you": "n";
  readonly "say.agent.waiting_n": "n";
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
  readonly "say.agents.steps": "n";
  readonly "say.agents.via": "title";
  readonly "say.appr.already_resolved": "by_device" | "decision_text";
  readonly "say.appr.deny_at": "deadline";
  readonly "say.appr.evidence": "confidence_text" | "resource" | "source_text";
  readonly "say.appr.from_script": "ordinal";
  readonly "say.appr.remember_what": "what";
  readonly "say.appr.subagent_asks": "executor" | "name" | "title";
  readonly "say.ask.page": "n" | "total";
  readonly "say.ask.resets": "time";
  readonly "say.clock.example": "time";
  readonly "say.conn.reconnecting": "seconds";
  readonly "say.conv.created_by_agent": "title";
  readonly "say.conv.delete_retained": "n";
  readonly "say.conv.imported": "exported" | "source";
  readonly "say.conv.timers_pending": "n" | "next";
  readonly "say.conv.tool_mode": "mode_text";
  readonly "say.conv.tool_mode_next": "mode_text";
  readonly "say.creation.cancelled": "name";
  readonly "say.creation.failed": "name";
  readonly "say.creation.percent": "n";
  readonly "say.cred.host_only": "host";
  readonly "say.ctx.agent_compacted": "n";
  readonly "say.ctx.observed": "used_tokens" | "window_text";
  readonly "say.ctx.usage": "est" | "left" | "pct";
  readonly "say.ctxw.about": "n";
  readonly "say.ctxw.auto": "at";
  readonly "say.ctxw.tip": "used" | "window";
  readonly "say.ctxw.tip_about": "used" | "window";
  readonly "say.ctxw.word": "n";
  readonly "say.desk.ask": "n";
  readonly "say.desk.ask_detail": "name";
  readonly "say.desk.confirm_restart_busy": "terminals" | "turns";
  readonly "say.desk.home_backed_up": "command";
  readonly "say.desk.preview_title": "host_port";
  readonly "say.desk.running": "n";
  readonly "say.desk.waiting": "n";
  readonly "say.desk.warn_other": "code" | "message";
  readonly "say.dev.capped_reason": "entrypoint_name";
  readonly "say.dev.confirmed_by": "device_name";
  readonly "say.dev.expires_minutes": "n";
  readonly "say.dev.expires_seconds": "n";
  readonly "say.dev.idle_after": "n";
  readonly "say.dev.invite_row": "expiry";
  readonly "say.dev.label": "app" | "system";
  readonly "say.dev.new_local_device": "kind" | "name" | "platform" | "registered";
  readonly "say.dev.paired_as": "name";
  readonly "say.dev.reach.at": "origin";
  readonly "say.dev.renews_on": "date";
  readonly "say.dev.revoke_title": "name";
  readonly "say.dev.seen": "when";
  readonly "say.dev.wants": "name";
  readonly "say.diff.base_commit": "head";
  readonly "say.diff.base_partial": "head";
  readonly "say.diff.changes_elsewhere": "workspace";
  readonly "say.ev.agent_note": "files_total" | "name" | "turns";
  readonly "say.ev.assurance_changed": "from_text" | "to_text";
  readonly "say.ev.attempt_error_final": "class_text";
  readonly "say.ev.attempt_error_retry": "after_ms" | "class_text";
  readonly "say.ev.binding_closed_unavailable": "executor";
  readonly "say.ev.binding_opened": "assurance_text" | "executor";
  readonly "say.ev.fork_origin": "title";
  readonly "say.ev.job_ended": "reason_text";
  readonly "say.ev.policy_set": "preset_text";
  readonly "say.ev.profile_switched": "from" | "to";
  readonly "say.ev.relocated": "from" | "to";
  readonly "say.ev.relocated_carried": "carried" | "left";
  readonly "say.ev.unknown": "event";
  readonly "say.ev.unknown_entry": "entry_kind";
  readonly "say.exe.acp.account": "name";
  readonly "say.exe.acp.mcp_unverified": "name";
  readonly "say.exe.acp.native_adapter": "product";
  readonly "say.exe.acp.native_mode": "name";
  readonly "say.exe.acp.rewind_restart": "name";
  readonly "say.exe.acp.usage_not_reported": "name";
  readonly "say.exe.installed_by_you": "executor";
  readonly "say.exe.path_version": "path" | "version";
  readonly "say.exe.woke.other": "wake";
  readonly "say.exec.checked": "when";
  readonly "say.exec.forget_title": "name";
  readonly "say.exec.models": "n";
  readonly "say.exec.step.update_to": "version";
  readonly "say.exec.still": "state";
  readonly "say.exec.title": "name" | "state";
  readonly "say.export.masked_best_effort": "n";
  readonly "say.export.with_children": "n";
  readonly "say.git.setup_failed": "detail";
  readonly "say.grant.expires_unused": "days";
  readonly "say.grant.expires_unused_at": "at";
  readonly "say.grant.last_used_approx": "at";
  readonly "say.handoff.agent_sandbox": "name";
  readonly "say.handoff.card": "from" | "mode_text" | "tier_text" | "to";
  readonly "say.handoff.children_continue": "n";
  readonly "say.handoff.estimate": "high" | "low";
  readonly "say.handoff.note": "name";
  readonly "say.handoff.notes_budget": "max" | "now";
  readonly "say.handoff.remaining_jobs": "n" | "name";
  readonly "say.handoff.repo_hooks_now": "hooks";
  readonly "say.handoff.switch_hint": "name";
  readonly "say.handoff.switch_pending": "name";
  readonly "say.handoff.switch_title": "name";
  readonly "say.handoff.tier_auto": "tier_text";
  readonly "say.input.invokes_skill": "name";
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
  readonly "say.list.card.approvals": "n";
  readonly "say.list.card.questions": "n";
  readonly "say.list.count": "n";
  readonly "say.list.failed": "reason";
  readonly "say.list.mark.agents": "n";
  readonly "say.list.mark.jobs": "n";
  readonly "say.list.mark.queued": "n";
  readonly "say.list.mark.timers": "n";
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
  readonly "say.mcp.issuer_host": "issuer_host";
  readonly "say.mcp.redirect_uri": "port";
  readonly "say.mcp.tools_changed_grants": "grants";
  readonly "say.model.listed_value": "value";
  readonly "say.model.unverified": "fields";
  readonly "say.notify.turn_end.completed": "title";
  readonly "say.notify.turn_end.failed": "title";
  readonly "say.notify.turn_end.interrupted": "title";
  readonly "say.notify.waiting": "title";
  readonly "say.obs.approvals.after_own_rules": "executor";
  readonly "say.obs.approvals.sandbox_escapes": "executor";
  readonly "say.obs.degraded": "items";
  readonly "say.pair.sas_show": "code";
  readonly "say.pair.web.code": "code";
  readonly "say.pairx.environment": "id";
  readonly "say.park.jobs_ended": "labels";
  readonly "say.park.subagents": "n";
  readonly "say.park.title_interrupted": "reason_text";
  readonly "say.park.waits_voided": "n";
  readonly "say.place.dir": "name";
  readonly "say.place.primary": "branch";
  readonly "say.place.worktree": "branch";
  readonly "say.progress.checkpoint": "files_done" | "files_total";
  readonly "say.progress.quiet": "minutes";
  readonly "say.progress.retry_wait": "class_text" | "seconds";
  readonly "say.project.confirmed_digests": "n";
  readonly "say.project.remove_body": "n";
  readonly "say.project.remove_title": "name";
  readonly "say.project.scratch_note": "root";
  readonly "say.q.unanswered_items": "items";
  readonly "say.queue.count": "n";
  readonly "say.queue.held": "reason_text";
  readonly "say.quota.left": "percent" | "span";
  readonly "say.quota.resets": "when";
  readonly "say.quota.scoped": "scope" | "span";
  readonly "say.quota.span.days": "n";
  readonly "say.quota.span.hours": "n";
  readonly "say.quota.unknown": "span";
  readonly "say.quota.unsupported": "names";
  readonly "say.quota.updated": "when";
  readonly "say.rbk.agents": "n" | "names" | "paths";
  readonly "say.rbk.class_uncovered": "why_text";
  readonly "say.rbk.copy_name": "copy_path";
  readonly "say.rbk.done_conflicts": "n";
  readonly "say.rbk.gap": "turn" | "why_text";
  readonly "say.rbk.separate_copy": "branch" | "name";
  readonly "say.rbk.stalled": "reason_text";
  readonly "say.rbk.turns": "turns";
  readonly "say.rbk.warn.unknown": "w";
  readonly "say.redact.copies": "places";
  readonly "say.relocate.agent_handoff": "executor";
  readonly "say.relocate.carried": "n";
  readonly "say.relocate.children": "names";
  readonly "say.relocate.children_stay": "names";
  readonly "say.relocate.left": "n";
  readonly "say.repo.ahead": "n";
  readonly "say.repo.comments": "n";
  readonly "say.repo.detached": "tip";
  readonly "say.repo.files": "n";
  readonly "say.repo.scope_base": "base";
  readonly "say.repo.selected": "n" | "total";
  readonly "say.repo.signal.behind": "n";
  readonly "say.repo.signal.dirty": "n";
  readonly "say.review.card": "n";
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
  readonly "say.start.in_use": "n";
  readonly "say.start.setting_up": "project";
  readonly "say.switch.carried": "n";
  readonly "say.switch.partial": "n";
  readonly "say.switch.window": "used" | "window";
  readonly "say.threads.clear_working": "n";
  readonly "say.threads.rounds": "n";
  readonly "say.threads.settled_at": "time";
  readonly "say.threads.todos": "n";
  readonly "say.threads.until": "time";
  readonly "say.time.at": "at";
  readonly "say.time.days": "n";
  readonly "say.time.hours": "n";
  readonly "say.time.minutes": "n";
  readonly "say.tl.anomaly": "rules";
  readonly "say.tl.attachment": "name" | "size";
  readonly "say.tl.batch": "n" | "verb";
  readonly "say.tl.cause.agent_input": "title";
  readonly "say.tl.cause.job_ended": "label";
  readonly "say.tl.cause.model_switch": "model";
  readonly "say.tl.cause.subagent_reply": "name";
  readonly "say.tl.cause.timer": "note";
  readonly "say.tl.cause.unknown": "kind";
  readonly "say.tl.changed_files": "n";
  readonly "say.tl.compacted_kernel": "freed" | "trigger_text";
  readonly "say.tl.composing": "name";
  readonly "say.tl.context_note": "bytes" | "label_text";
  readonly "say.tl.elapsed": "time";
  readonly "say.tl.exit_code": "code";
  readonly "say.tl.failed_count": "n";
  readonly "say.tl.hook": "duration_ms" | "effect_text" | "event" | "hook_id";
  readonly "say.tl.image_blocked": "url";
  readonly "say.tl.inherited_turns": "n";
  readonly "say.tl.link_blocked": "url";
  readonly "say.tl.mark.switched": "name";
  readonly "say.tl.milliseconds": "n";
  readonly "say.tl.minutes_seconds": "m" | "s";
  readonly "say.tl.more_files": "n";
  readonly "say.tl.more_work": "n";
  readonly "say.tl.native_subagent": "executor";
  readonly "say.tl.note_back": "n";
  readonly "say.tl.note_ref": "n";
  readonly "say.tl.opaque": "bytes" | "native_kind";
  readonly "say.tl.opaque_unknown_size": "native_kind";
  readonly "say.tl.plan_progress": "done" | "total";
  readonly "say.tl.reasoning_hidden": "opaque_bytes";
  readonly "say.tl.revert_turns": "n";
  readonly "say.tl.rewind": "turns";
  readonly "say.tl.rewound_turns": "n";
  readonly "say.tl.seconds": "n";
  readonly "say.tl.skipped_entries": "n";
  readonly "say.tl.steps": "n";
  readonly "say.tl.steps_denied": "n";
  readonly "say.tl.steps_failed": "n";
  readonly "say.tl.steps_files": "n";
  readonly "say.tl.steps_unapproved": "n";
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
  readonly "say.tool.denied": "why_text";
  readonly "say.tool.files_more": "files_count";
  readonly "say.tool.output_skipped": "bytes";
  readonly "say.tool.output_truncated": "total_bytes";
  readonly "say.tool.skipped_denied": "n";
  readonly "say.trust.compared_with": "total";
  readonly "say.turn.ref": "first_line" | "time";
  readonly "say.upg.rolled_back": "reason";
  readonly "say.upg.will_interrupt": "terminals" | "turns";
  readonly "say.usage.at_least": "n";
  readonly "say.usage.cost_reported_by": "executor";
  readonly "say.usage.kept_after_delete": "days";
  readonly "say.usage.more": "n";
  readonly "say.usage.not_reported": "executor";
  readonly "say.usage.reported_by": "executor";
  readonly "say.usage.share_cost": "share";
  readonly "say.usage.share_tokens": "share";
  readonly "say.usage.threads": "n";
  readonly "say.usage.token_count": "n";
  readonly "say.usage.unpriced_share": "share";
  readonly "say.ws.baseline_building": "bytes" | "files";
  readonly "say.ws.has_changes": "n";
}

export const table: Readonly<Record<"en" | "zh", Readonly<Record<MessageKey, string>>>> = {
  en: {
    "act.addp.add": "Add {name}",
    "act.addp.back": "Back",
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
    "act.agent.merge": "Merge back",
    "act.agent.open": "Open sub-conversation",
    "act.agent.stop": "Stop it",
    "act.agent.stop_tree": "Stop everything",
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
    "act.ask.dismiss": "Got it",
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
    "act.common.confirm": "Confirm",
    "act.common.copy_id": "Copy ID",
    "act.common.details": "Details",
    "act.common.keep": "Not now",
    "act.common.retry": "Try again",
    "act.common.undo": "Undo",
    "act.composer.attach": "Add images or files",
    "act.composer.clear": "Clear context",
    "act.composer.detach": "Remove {name}",
    "act.composer.model": "Switch model",
    "act.composer.release": "Release",
    "act.composer.send": "Send",
    "act.conn.copy_details": "Copy details",
    "act.conn.frames_on": "Show live output",
    "act.creation.dismiss": "Dismiss",
    "act.ctx.compact": "Compact context",
    "act.ctxw.compact": "Compact",
    "act.desk.keep": "Keep Running in Background",
    "act.desk.open": "Open {name}",
    "act.desk.restart": "Restart Kraka desktop",
    "act.desk.stop": "Stop Them and Quit",
    "act.dev.acknowledge": "Got it",
    "act.dev.activity": "See its activity",
    "act.dev.allow": "Allow",
    "act.dev.connect": "Connect a device",
    "act.dev.copy_address": "Copy address",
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
    "act.diag.export": "Export diagnostics",
    "act.diff.accept_hunk": "Accept hunk",
    "act.diff.reject_hunk": "Reject hunk",
    "act.diff.view_recorded": "View recorded changes",
    "act.exec.back": "Back",
    "act.exec.check_again": "Check again",
    "act.exec.copy": "Copy",
    "act.exec.forget": "Forget",
    "act.exec.get": "Download",
    "act.exec.open": "Open",
    "act.exec.probe": "Check again",
    "act.exec.sign_in": "Sign in",
    "act.exec.turn_off": "Turn off",
    "act.exec.turn_on": "Turn on",
    "act.file.add_deny_read": "Add to deny-read list",
    "act.fork": "Fork from here",
    "act.frame.app_menu": "Application menu",
    "act.frame.resize_sidebar": "Resize sidebar",
    "act.frame.toggle_sidebar": "Toggle sidebar",
    "act.git.commit_and_merge": "Commit these changes and merge",
    "act.git.run_setup_in_terminal": "Run setup command in terminal",
    "act.git.setup_dont_wait": "Don't wait",
    "act.grant.issue": "Add grant",
    "act.grant.revoke": "Revoke grant",
    "act.handoff.ask_next": "Ask me what to work on in the next reply",
    "act.handoff.cancel": "Cancel handoff",
    "act.handoff.open": "Switch executor",
    "act.handoff.proceed": "Hand off anyway",
    "act.handoff.stop_reply": "Stop current reply",
    "act.handoff.switch_now": "Switch",
    "act.handoff.undo_switch": "Undo switch",
    "act.handoff.use_window": "Use this model with less room for the conversation",
    "act.input.queue": "Queue for next turn",
    "act.input.queue_instead": "Queue instead",
    "act.interject.resend": "Send again",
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
    "act.list.collapse_all": "Collapse all",
    "act.list.copy_path": "Copy path",
    "act.list.dismiss": "Dismiss",
    "act.list.expand_all": "Expand all",
    "act.list.mark_read": "Mark as read",
    "act.list.more": "More actions",
    "act.list.new": "New conversation",
    "act.list.new_in": "New conversation in {name}",
    "act.list.new_scratch": "New conversation without a project",
    "act.list.notices": "Notifications",
    "act.list.older": "Older conversations",
    "act.list.pin": "Pin",
    "act.list.project.add": "Add project…",
    "act.list.remove": "Delete…",
    "act.list.remove_confirm": "Delete",
    "act.list.rename": "Rename",
    "act.list.show_archived": "Show archived",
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
    "act.mcp.login": "Sign in",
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
    "act.model.adopt": "Adopt",
    "act.model.declare_no_tools": "Declare {model} as not supporting tools",
    "act.new.full_access_for_conv": "Use full access for this conversation",
    "act.notify.open_settings": "Open Notification Settings",
    "act.notify.test": "Try It",
    "act.pair.begin": "Pair a new device",
    "act.pair.confirm": "Confirm pairing",
    "act.pair.reject": "Reject",
    "act.pair.request": "Request access",
    "act.pair.restart": "Start over",
    "act.pair.resume": "Resume",
    "act.pair.trust": "Trust this host",
    "act.pair.use_link": "Use link",
    "act.pairx.hide_full": "Hide",
    "act.pairx.reload": "Reload",
    "act.pairx.show_full": "Show in full",
    "act.pairx.start_over": "Start over",
    "act.park.continue": "Continue",
    "act.park.retry": "Retry",
    "act.park.rewind": "Rewind",
    "act.park.view_changes": "See what changed in the workspace since",
    "act.plat.known_limits": "Known limits on this platform",
    "act.poai.continue_with_chatgpt": "Continue with ChatGPT",
    "act.poai.manage_usage": "Manage usage",
    "act.poai.use_api_key": "Use an API key instead",
    "act.policy.choose": "Choose a policy for this conversation",
    "act.port.ask_agent_unsandboxed": "Let the agent ask to run it outside the sandbox",
    "act.port.net_open": "Set this conversation's network to unrestricted",
    "act.port.run_in_terminal": "Start it yourself in the terminal",
    "act.port.static_preview": "Static preview",
    "act.project.cleanup": "Clean up unchanged worktrees",
    "act.project.convert": "Turn into a project",
    "act.project.copy_path": "Copy path",
    "act.project.more": "More for {name}",
    "act.project.open": "Project page",
    "act.project.remove": "Remove project",
    "act.project.remove_confirm": "Remove",
    "act.project.remove_more": "Remove project…",
    "act.project.rename": "Rename",
    "act.project.rename_more": "Rename…",
    "act.q.skip": "Skip",
    "act.queue.collapse": "Hide queued messages",
    "act.queue.expand": "Show queued messages",
    "act.queue.release": "Release queued inputs",
    "act.queue.resume": "Resume",
    "act.queue.save": "Save",
    "act.queue.withdraw": "Withdraw",
    "act.quota.risk_info": "Risk notice",
    "act.rbk.apply": "Restore as planned",
    "act.rbk.before_turn": "Go back to before this turn",
    "act.rbk.cancel": "Cancel it",
    "act.rbk.go_elsewhere": "Undo there",
    "act.rbk.keep": "Keep current",
    "act.rbk.overwrite": "Overwrite as planned",
    "act.rbk.restart_native": "Start a new native session on the next input",
    "act.rbk.resume": "Finish it",
    "act.rbk.save_copy": "Save a copy, then overwrite",
    "act.rbk.undo": "Undo this rollback",
    "act.rbk.undo_files": "Undo the file rollback",
    "act.rbk.workspace_to": "Restore the whole workspace to a point in time",
    "act.recent.more": "More…",
    "act.relocate.confirm": "Move",
    "act.relocate.open": "Move to another workspace",
    "act.repo.branch": "Switch branch",
    "act.repo.close_panel": "Close panel",
    "act.repo.commit": "Commit",
    "act.repo.commit_push": "Commit and push",
    "act.repo.commit_push_pull": "Commit, push and open PR",
    "act.repo.create_branch": "Create branch “{name}”",
    "act.repo.dismiss": "Done",
    "act.repo.link": "Link",
    "act.repo.open_panel": "Changes and pull requests",
    "act.repo.open_pull": "Open in browser",
    "act.repo.pull_behind": "Pull {n, plural, one {# commit} other {# commits}}",
    "act.repo.pull_request": "Open PR",
    "act.repo.push": "Push",
    "act.repo.push_pull": "Push and open PR",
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
    "act.start.binding": "Choose an executor",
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
    "act.tl.hide_changes": "Hide changes",
    "act.tl.inspect_step": "See what the model saw",
    "act.tl.latest": "Jump to latest",
    "act.tl.more_choices": "More choices",
    "act.tl.open_thread": "Open conversation",
    "act.tl.remove_queued": "Remove",
    "act.tl.revert_files": "Revert files too",
    "act.tl.revert_keep": "Keep file changes",
    "act.tl.save_secret": "Save securely",
    "act.tl.send_now": "Send now",
    "act.tl.submit": "Submit",
    "act.tl.tool.copy_command": "Copy command",
    "act.tl.tool.copy_output": "Copy output",
    "act.tl.tool.open_link": "Open {host}",
    "act.tl.view_changes": "View changes",
    "act.tool.earlier_calls": "Earlier calls",
    "act.tool.load_input": "Show full arguments",
    "act.tool.open_script": "Open script",
    "act.tool.view_changes": "See actual changes",
    "act.trust.confirm": "Trust this configuration",
    "act.trust.open": "Review trust",
    "act.trust.revoke_all": "Revoke all confirmations for this project",
    "act.trust.revoke_one": "Revoke this confirmation",
    "act.turn.edit": "Edit and resend",
    "act.turn.interrupt": "Interrupt this turn",
    "act.worktree.rebuild": "Recreate",
    "enum.ApprovalDelivery.delivered": "delivered",
    "enum.ApprovalDelivery.failed": "not delivered",
    "enum.ApprovalDelivery.moot": "no longer awaited",
    "enum.ApprovalDelivery.not_applicable": "—",
    "enum.ApprovalDelivery.pending": "delivering",
    "enum.AskMode.always": "ask for every side effect",
    "enum.AskMode.never": "never ask",
    "enum.AskMode.on_escalation": "ask only beyond the sandbox",
    "enum.Assurance.gate": "approval gate only",
    "enum.Assurance.none": "no restriction",
    "enum.Assurance.os_executor": "agent's own sandbox",
    "enum.Assurance.os_kraka": "Kraka sandbox",
    "enum.AuthKind.api_key": "API key",
    "enum.AuthKind.chatgpt_oauth": "ChatGPT plan sign-in",
    "enum.AuthKind.none": "no authentication",
    "enum.AuthzBy.approval": "approved by you",
    "enum.AuthzBy.executor_self": "allowed by the agent itself",
    "enum.AuthzBy.grant": "existing grant",
    "enum.AuthzBy.policy": "allowed by policy",
    "enum.AuthzBy.sandbox": "inside the sandbox",
    "enum.Baseline.absent": "no baseline yet",
    "enum.Baseline.building": "building baseline",
    "enum.Baseline.ready": "baseline ready",
    "enum.Baseline.stale": "baseline outdated, rebuilding",
    "enum.CapabilityClass.agent_native": "The agent's own request",
    "enum.CapabilityClass.conversation": "Act on another conversation",
    "enum.CapabilityClass.delegate": "Delegate to another executor",
    "enum.CapabilityClass.exec": "Run a command in the sandbox",
    "enum.CapabilityClass.exec_unsandboxed": "Run a command outside the sandbox",
    "enum.CapabilityClass.fs_read": "Read files",
    "enum.CapabilityClass.fs_write": "Write files",
    "enum.CapabilityClass.mcp_tool": "Use an MCP tool",
    "enum.CapabilityClass.net_connect": "Connect to the network",
    "enum.CapabilityClass.plan_exit": "Leave plan mode",
    "enum.CapabilityClass.port_forward": "Forward a port",
    "enum.CapabilityClass.protected_write": "Change a protected file",
    "enum.CapabilityClass.repo_config": "Enable repository config",
    "enum.CapabilityClass.unknown": "Other request",
    "enum.CheckpointKind.action": "before a file action",
    "enum.CheckpointKind.baseline": "workspace baseline",
    "enum.CheckpointKind.review": "review baseline",
    "enum.CheckpointKind.safety": "safety backup before a rollback",
    "enum.CheckpointKind.turn": "end of a turn",
    "enum.CheckpointState.abandoned": "abandoned",
    "enum.CheckpointState.captured": "available",
    "enum.CheckpointState.capturing": "capturing",
    "enum.CheckpointState.expired": "expired",
    "enum.CheckpointState.unavailable": "unavailable",
    "enum.ChildOmitted.nothing_trusted": "its record is damaged with nothing trustworthy",
    "enum.ChildOmitted.parent_partial": "the main conversation was only partly exported",
    "enum.ChildOmitted.unknown": "not included",
    "enum.CleanupOutcome.cleaned": "Cleaned up",
    "enum.CleanupOutcome.kept": "Kept",
    "enum.CloseReason.auth_failed": "authentication failed",
    "enum.CloseReason.device_expired": "this device expired",
    "enum.CloseReason.device_revoked": "this device was revoked",
    "enum.CloseReason.handshake_timeout": "authentication timed out",
    "enum.CloseReason.idle": "idle too long",
    "enum.CloseReason.lagged_out": "this device fell too far behind",
    "enum.CloseReason.overloaded": "Kraka is overloaded",
    "enum.CloseReason.protocol_error": "communication error",
    "enum.CloseReason.remote_disabled": "remote access was turned off",
    "enum.CloseReason.restart": "Kraka is restarting",
    "enum.CloseReason.shutdown": "Kraka shut down",
    "enum.CloseReason.upgrade": "Kraka is upgrading",
    "enum.CloseReason.version_unsupported": "incompatible versions",
    "enum.CompactTrigger.auto": "automatic",
    "enum.CompactTrigger.manual": "requested by you",
    "enum.Confidence.certain": "certain",
    "enum.Confidence.likely": "likely",
    "enum.Confidence.unknown": "uncertain",
    "enum.ConfigClass.command": "Command",
    "enum.ConfigClass.external": "External agent config",
    "enum.ConfigClass.hooks": "Hooks",
    "enum.ConfigClass.instructions": "Instructions",
    "enum.ConfigClass.kraka_other": "Other Kraka config",
    "enum.ConfigClass.mcp": "MCP config",
    "enum.ConfigClass.skill": "Skill",
    "enum.ContextLabel.agent_reply": "Sub-agent reply",
    "enum.ContextLabel.command": "Command",
    "enum.ContextLabel.delegation": "Delegation note",
    "enum.ContextLabel.environment": "Environment",
    "enum.ContextLabel.external_changes": "Outside changes to the workspace",
    "enum.ContextLabel.file_ref": "Files you referenced",
    "enum.ContextLabel.handoff": "Handoff",
    "enum.ContextLabel.hook": "Hook output",
    "enum.ContextLabel.interrupted": "Note about the interrupted turn",
    "enum.ContextLabel.memory": "Memory",
    "enum.ContextLabel.plan_mode": "Plan mode note",
    "enum.ContextLabel.project_instructions": "Project instructions",
    "enum.ContextLabel.reminder": "Reminder",
    "enum.ContextLabel.reread": "Files re-read after compaction",
    "enum.ContextLabel.skill": "Skill",
    "enum.ContextLabel.skill_catalog": "Available skills",
    "enum.ContextLabel.tool_catalog": "Tool library catalog",
    "enum.ContextLabel.unknown": "Added to context",
    "enum.ConvPlace.new_worktree": "New worktree",
    "enum.ConvPlace.primary": "Main checkout",
    "enum.ConvPlace.workspace": "Existing worktree",
    "enum.ConvStatus.failed": "Failed",
    "enum.ConvStatus.held": "Queue on hold",
    "enum.ConvStatus.idle": "Idle",
    "enum.ConvStatus.interrupted": "Interrupted",
    "enum.ConvStatus.running": "Running",
    "enum.ConvStatus.stopping": "Stopping",
    "enum.ConvStatus.unbound": "No executor",
    "enum.ConvStatus.waiting_agents": "Waiting for sub-agents",
    "enum.ConvStatus.waiting_user": "Waiting for you",
    "enum.Decision.allow": "Allow",
    "enum.Decision.deny": "Deny",
    "enum.DecisionDone.allow": "approved",
    "enum.DecisionDone.deny": "denied",
    "enum.DegradeWhy.net_allowlist_unsupported":
      "its sandbox can only turn the network fully on or off",
    "enum.DegradeWhy.no_os_boundary": "no sandbox here, so it falls back to asking every time",
    "enum.DegradeWhy.unknown": "tightened",
    "enum.DelegateContext.fork": "with this conversation so far",
    "enum.DelegateContext.handoff": "with a handoff summary",
    "enum.DelegateContext.none": "without context",
    "enum.DelegateMode.background": "in the background",
    "enum.DelegateMode.wait": "wait for it",
    "enum.DenialSource.executor": "reported by the agent",
    "enum.DenialSource.os_log": "system log",
    "enum.DenialSource.output": "command output",
    "enum.DenialSource.proxy": "egress proxy",
    "enum.DenialSource.seccomp": "syscall filter",
    "enum.DenialSource.unknown": "other",
    "enum.DenyCause.expired": "no answer, so it was denied",
    "enum.DenyCause.hook": "a hook vetoed it",
    "enum.DenyCause.policy": "the policy does not allow it",
    "enum.DenyCause.user": "you denied it",
    "enum.DeviceKind.cli": "Command line",
    "enum.DeviceKind.desktop": "Desktop",
    "enum.DeviceKind.share": "Read-only share",
    "enum.DeviceKind.web": "Web",
    "enum.DeviceState.active": "Active",
    "enum.DeviceState.expired": "Expired",
    "enum.DeviceState.revoked": "Revoked",
    "enum.DeviceTier.full": "Full",
    "enum.DeviceTier.read_only": "Read-only",
    "enum.DeviceTier.restricted": "Restricted",
    "enum.DisplayKind.delete": "delete",
    "enum.DisplayKind.edit": "edit",
    "enum.DisplayKind.execute": "run command",
    "enum.DisplayKind.fetch": "fetch",
    "enum.DisplayKind.mcp": "MCP tool",
    "enum.DisplayKind.move": "move",
    "enum.DisplayKind.other": "other",
    "enum.DisplayKind.plan": "plan",
    "enum.DisplayKind.question": "question",
    "enum.DisplayKind.read": "read",
    "enum.DisplayKind.search": "search",
    "enum.DisplayKind.task": "sub-task",
    "enum.DisplayKind.unknown": "tool call",
    "enum.Executor.acp": "ACP agent",
    "enum.Executor.claude_code": "Claude Code",
    "enum.Executor.codex": "Codex",
    "enum.Executor.kernel": "Kraka kernel",
    "enum.Executor.opencode": "OpenCode",
    "enum.Executor.pi": "Pi",
    "enum.ExtUnitWhy.unknown": "not in effect",
    "enum.FileChange.created": "created",
    "enum.FileChange.deleted": "deleted",
    "enum.FileChange.modified": "modified",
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
    "enum.FsScope.read_only": "read-only",
    "enum.FsScope.unrestricted": "unrestricted",
    "enum.FsScope.workspace_write": "can write the workspace",
    "enum.GrantScope.conversation": "This conversation",
    "enum.GrantScope.conversation_tree": "This conversation (including its sub-agents)",
    "enum.GrantScope.global": "Everywhere",
    "enum.GrantScope.once": "Just this once",
    "enum.GrantScope.project": "This project",
    "enum.GrantScope.turn": "For this turn",
    "enum.GrantState.active": "Active",
    "enum.GrantState.consumed": "Used",
    "enum.GrantState.expired": "Expired",
    "enum.GrantState.revoked": "Revoked",
    "enum.GrantState.suspended": "Not in effect for the current executor",
    "enum.HandoffBlocked.blockers_unresolved": "some losses need a decision",
    "enum.HandoffBlocked.handoff_pending": "a handoff is already pending",
    "enum.HandoffBlocked.turn_active": "a turn is running",
    "enum.HandoffBlocked.unknown": "cannot hand off now",
    "enum.HandoffLoss.assurance_lower": "Assurance is weaker than before ({d}).",
    "enum.HandoffLoss.background_job":
      "{n} background jobs are still running or unknown; it cannot control them, but you can.",
    "enum.HandoffLoss.budget_trimmed": "{n} items were left out or shortened to fit.",
    "enum.HandoffLoss.changed_files_unlisted": "{n} changed files are not listed by name.",
    "enum.HandoffLoss.checkpoint_unavailable": "The list of changed files could not be computed.",
    "enum.HandoffLoss.ext_surfaces":
      "{n} project instructions, skills, memories and hooks Kraka applied are not carried over ({d}); it loads its own, and those hooks' checks stop running.",
    "enum.HandoffLoss.grant_below_assurance":
      "{n} standing grants do not apply at its assurance level; you will be asked again.",
    "enum.HandoffLoss.imported_history": "This history was imported from a file and is unverified.",
    "enum.HandoffLoss.input_attachment":
      "{n} images or files you attached earlier are not carried over and cannot be looked up.",
    "enum.HandoffLoss.long_text_truncated": "{n} long messages were shortened in the middle.",
    "enum.HandoffLoss.native_compaction":
      "An earlier agent compacted its context {n} times; what it kept is unknown, but Kraka's record is complete.",
    "enum.HandoffLoss.native_hidden_state":
      "Kraka never saw the internal context of {n} earlier agent sessions.",
    "enum.HandoffLoss.no_recall": "It cannot look up the full record; the handoff is all it gets.",
    "enum.HandoffLoss.policy_adjusted": "The policy will be tightened for it ({d}).",
    "enum.HandoffLoss.reasoning_text":
      "{n} pieces of visible reasoning from earlier turns are not included.",
    "enum.HandoffLoss.redacted_content":
      "{n} removed or unavailable entries are shown as placeholders.",
    "enum.HandoffLoss.signed_reasoning":
      "{n} pieces of encrypted or signed reasoning are readable only by the model that produced them.",
    "enum.HandoffLoss.subagent_detail": "{n} sub-agent runs carry only their task and result.",
    "enum.HandoffLoss.task_unavailable":
      "No task statement from you is available; it will ask what you want first.",
    "enum.HandoffLoss.tool_call_structure":
      "{n} tool calls are reduced to one line each; arguments and full outputs require lookup.",
    "enum.HandoffLoss.unknown": "Content that cannot carry over ({type})",
    "enum.HandoffLoss.unresolved_call":
      "{n} calls have unknown results; they may or may not have taken effect.",
    "enum.HandoffLoss.window_too_small":
      "The handoff may take up a large share of its context window.",
    "enum.HandoffMethod.kernel_segment": "given to the Kraka kernel",
    "enum.HandoffMethod.native_inject": "written into its native history",
    "enum.HandoffMethod.prefixed_input": "delivered with the first input",
    "enum.HandoffMode.delta": "only what was missed",
    "enum.HandoffMode.full": "full",
    "enum.HandoffState.cancelled": "cancelled",
    "enum.HandoffState.committed": "committed, awaiting delivery",
    "enum.HandoffState.delivered": "delivered",
    "enum.HandoffState.failed": "failed",
    "enum.HandoffTier.large": "Large (up to 24,000 tokens)",
    "enum.HandoffTier.medium": "Medium (about 8,000 tokens)",
    "enum.HandoffTier.small": "Small (about 3,000 tokens)",
    "enum.HookEffect.blocked": "blocked",
    "enum.HookEffect.context": "added context",
    "enum.HookEffect.error": "error",
    "enum.HookEffect.none": "no effect",
    "enum.InterjectState.admitted": "received",
    "enum.InterjectState.converted": "turned into a queued input",
    "enum.InterjectState.delivered": "delivered",
    "enum.InterjectState.seen": "seen",
    "enum.InterjectState.void": "not delivered",
    "enum.InterjectVoid.unknown": "not delivered",
    "enum.InterruptReason.daemon_restart": "Kraka restarted",
    "enum.InterruptReason.executor_exit": "the executor exited or stopped responding",
    "enum.InterruptReason.handoff": "switching executors",
    "enum.InterruptReason.limit": "a limit was reached",
    "enum.InterruptReason.parent": "the main conversation stopped it",
    "enum.InterruptReason.shutdown": "Kraka shut down",
    "enum.InterruptReason.sleep": "the computer slept",
    "enum.InterruptReason.upgrade": "Kraka upgraded",
    "enum.InterruptReason.user": "stopped by you",
    "enum.ItemKind.assistant_text": "Reply",
    "enum.ItemKind.compaction": "Compaction",
    "enum.ItemKind.context_note": "Context added",
    "enum.ItemKind.event": "Event",
    "enum.ItemKind.handoff": "Handoff",
    "enum.ItemKind.hook": "Hook",
    "enum.ItemKind.hosted_tool": "Provider tool",
    "enum.ItemKind.interjection": "Interjection",
    "enum.ItemKind.notice": "Notice",
    "enum.ItemKind.opaque": "Unreadable content",
    "enum.ItemKind.parking": "Stop point",
    "enum.ItemKind.plan": "Plan",
    "enum.ItemKind.reasoning": "Reasoning",
    "enum.ItemKind.rewind": "Rewind",
    "enum.ItemKind.tool": "Tool call",
    "enum.ItemKind.user_input": "Input",
    "enum.JobEndReason.daemon_restart": "ended when Kraka restarted",
    "enum.JobEndReason.exit": "exited",
    "enum.JobEndReason.limit": "hit a limit",
    "enum.JobEndReason.stopped": "stopped",
    "enum.JobEndReason.unknown": "ended in an unknown way",
    "enum.KeyProtection.file": "file",
    "enum.KeyProtection.hardware": "hardware-protected",
    "enum.KeyProtection.os_keystore": "system keystore",
    "enum.KeyProtection.webcrypto": "browser non-exportable key",
    "enum.LeftReason.after": "changed by someone else afterwards",
    "enum.LeftReason.before": "had uncommitted changes before this conversation touched it",
    "enum.LeftReason.mixed": "cannot tell who changed it",
    "enum.LossLevel.blocker": "needs your decision",
    "enum.LossLevel.info": "does not affect continuing",
    "enum.LossLevel.notice": "carried over in reduced form",
    "enum.LossLevel.warning": "will make a difference",
    "enum.NetMode.allowlist": "allowed hosts only",
    "enum.NetMode.off": "no network",
    "enum.NetMode.open": "unrestricted",
    "enum.PermissionMode.ask": "Ask every time",
    "enum.PermissionMode.edits": "Edit files without asking",
    "enum.PermissionMode.open": "Full access",
    "enum.PlanAction.create": "re-create",
    "enum.PlanAction.delete": "delete",
    "enum.PlanAction.restore": "restore",
    "enum.PlanStatus.completed": "done",
    "enum.PlanStatus.in_progress": "in progress",
    "enum.PlanStatus.pending": "to do",
    "enum.PolicyPreset.ask": "Ask every time",
    "enum.PolicyPreset.full_access": "Full access",
    "enum.PolicyPreset.unattended": "Unattended",
    "enum.PolicyPreset.workspace_auto": "Auto within workspace",
    "enum.PolicySource.conversation": "set for this conversation",
    "enum.PolicySource.default": "default",
    "enum.PolicySource.global": "set globally",
    "enum.PolicySource.project": "set for the project",
    "enum.ProviderErrClass.auth_expired": "sign-in expired",
    "enum.ProviderErrClass.auth_invalid": "invalid credential",
    "enum.ProviderErrClass.content_filtered": "content filtered",
    "enum.ProviderErrClass.context_overflow": "context overflow",
    "enum.ProviderErrClass.invalid_request": "request rejected",
    "enum.ProviderErrClass.model_not_found": "model not found",
    "enum.ProviderErrClass.network": "network problem",
    "enum.ProviderErrClass.overloaded": "provider overloaded",
    "enum.ProviderErrClass.payload_too_large": "request too large",
    "enum.ProviderErrClass.policy_denied": "refused by provider policy",
    "enum.ProviderErrClass.protocol": "malformed response",
    "enum.ProviderErrClass.quota": "quota used up",
    "enum.ProviderErrClass.rate_limit": "rate limited",
    "enum.ProviderErrClass.replay_rejected": "earlier content rejected",
    "enum.ProviderErrClass.server_error": "provider error",
    "enum.ProviderErrClass.timeout": "timeout",
    "enum.ProviderErrClass.unknown": "error",
    "enum.QuestionInvalid.no_free_text": "free text not allowed",
    "enum.QuestionInvalid.no_options": "this question has no options",
    "enum.QuestionInvalid.not_multi": "only one option allowed",
    "enum.QuestionInvalid.unknown_id": "no such question",
    "enum.QuestionInvalid.unknown_option": "no such option",
    "enum.ReasoningForm.full": "Reasoning",
    "enum.ReasoningForm.none": "Reasoning not provided",
    "enum.ReasoningForm.summary": "Reasoning summary",
    "enum.ReasoningForm.unknown": "Reasoning",
    "enum.ReplyStatus.completed": "done",
    "enum.ReplyStatus.failed": "failed",
    "enum.ReplyStatus.interrupted": "interrupted",
    "enum.ReplyStatus.not_started": "did not start",
    "enum.RollbackState.applying": "rolling back",
    "enum.RollbackState.done": "done",
    "enum.RollbackState.done_with_conflicts": "done, with conflicts to resolve",
    "enum.RollbackState.failed": "failed",
    "enum.RollbackState.planned": "planned",
    "enum.RollbackState.safeguarded": "safety backup taken",
    "enum.RollbackState.undone": "undone",
    "enum.SecRuleGroup.api_key": "API key",
    "enum.SecRuleGroup.auth_header": "Value in an authentication header",
    "enum.SecRuleGroup.cloud": "Cloud-service or encryption key",
    "enum.SecRuleGroup.code_host": "Code-hosting or package-registry token",
    "enum.SecRuleGroup.config_value": "Setting that looks like a password or key",
    "enum.SecRuleGroup.jwt": "Sign-in token (JWT)",
    "enum.SecRuleGroup.kraka_link": "Kraka pairing or share link",
    "enum.SecRuleGroup.messaging": "Messaging-service token",
    "enum.SecRuleGroup.private_key": "Private key",
    "enum.SecRuleGroup.url_credential": "Credential inside an address",
    "enum.SettleItem.checkpoint": "Checkpoint",
    "enum.SettleItem.search_index": "Search index",
    "enum.SettleItem.title": "Title",
    "enum.SettleItem.usage": "Usage",
    "enum.SettleState.done": "done",
    "enum.SettleState.failed": "failed",
    "enum.SettleState.pending": "in progress",
    "enum.SettleState.unavailable": "unavailable",
    "enum.StopEvidence.confirmed": "confirmed stopped",
    "enum.StopEvidence.killed": "forcibly ended",
    "enum.StopEvidence.process_gone": "the process is gone",
    "enum.StopEvidence.unconfirmed_timeout": "could not confirm it stopped",
    "enum.SwitchLoss.unknown": "content that cannot carry over",
    "enum.SwitchRefusal.inputTooLarge": "The conversation is too large for it",
    "enum.SwitchRefusal.invalidState": "Can't switch right now",
    "enum.SwitchRefusal.sourceUnavailable": "The current session can't be read",
    "enum.SwitchRefusal.targetUnavailable": "That executor is unavailable",
    "enum.SwitchRefusal.unsupported": "It doesn't support this switch",
    "enum.TimerState.cancelled": "Cancelled (the conversation was rewound to before it)",
    "enum.TimerState.daemon_restart": "Ended with a restart; it did not go off",
    "enum.TimerState.due": "Came due",
    "enum.TimerState.pending": "Waiting",
    "enum.TlsTermination.daemon": "Kraka itself",
    "enum.TlsTermination.own_device": "your own device",
    "enum.TlsTermination.third_party": "a third party",
    "enum.ToolMode.code_only": "Scripts only",
    "enum.ToolMode.direct": "Direct calls",
    "enum.ToolMode.mixed": "Direct calls and scripts",
    "enum.ToolName.apply_patch": "Apply patch",
    "enum.ToolName.ask_user": "Ask you",
    "enum.ToolName.call": "Call tool",
    "enum.ToolName.checkpoint_diff": "Diff checkpoints",
    "enum.ToolName.code": "Run script",
    "enum.ToolName.conversation_create": "Create conversation",
    "enum.ToolName.conversation_list": "List conversations",
    "enum.ToolName.conversation_send": "Message conversation",
    "enum.ToolName.delegate": "Delegate",
    "enum.ToolName.edit_file": "Edit file",
    "enum.ToolName.history_search": "Search history",
    "enum.ToolName.job_stop": "Stop job",
    "enum.ToolName.read_file": "Read file",
    "enum.ToolName.send_message": "Message sub-agent",
    "enum.ToolName.shell": "Run command",
    "enum.ToolName.skill": "Load skill",
    "enum.ToolName.stop_agent": "Stop sub-agent",
    "enum.ToolName.tool_search": "Find tools",
    "enum.ToolName.unknown": "Tool",
    "enum.ToolName.wake": "Set timer",
    "enum.ToolName.web_fetch": "Fetch web page",
    "enum.ToolName.web_search": "Web search",
    "enum.ToolName.write_file": "Write file",
    "enum.ToolState.awaiting_approval": "waiting for approval",
    "enum.ToolState.called": "about to run",
    "enum.ToolState.composing": "writing arguments",
    "enum.ToolState.ended": "ended",
    "enum.ToolState.incomplete": "incomplete",
    "enum.ToolState.malformed": "malformed",
    "enum.ToolState.partial": "partial call",
    "enum.ToolState.running": "running",
    "enum.ToolStatus.cancelled": "cancelled",
    "enum.ToolStatus.denied": "denied",
    "enum.ToolStatus.error": "failed",
    "enum.ToolStatus.interrupted": "interrupted",
    "enum.ToolStatus.ok": "succeeded",
    "enum.ToolStatus.timeout": "timed out",
    "enum.TurnMode.normal": "Normal",
    "enum.TurnMode.plan": "Plan mode",
    "enum.TurnOutcome.completed": "Completed",
    "enum.TurnOutcome.failed": "Failed",
    "enum.TurnOutcome.interrupted": "Interrupted",
    "enum.TurnOutcome.withdrawn": "Withdrawn",
    "enum.TurnState.awaiting_recovery": "Awaiting recovery",
    "enum.TurnState.ended": "Ended",
    "enum.TurnState.queued": "Queued",
    "enum.TurnState.running": "Running",
    "enum.TurnState.stopping": "Stopping",
    "enum.TurnSubstate.compacting": "Compacting context",
    "enum.TurnSubstate.idle_agent": "The agent is idle for now",
    "enum.TurnSubstate.running_tool": "Running a tool",
    "enum.TurnSubstate.streaming": "Writing",
    "enum.TurnSubstate.waiting_approval": "Waiting for your approval",
    "enum.TurnSubstate.waiting_checkpoint": "Waiting for the previous checkpoint",
    "enum.TurnSubstate.waiting_model": "Waiting for the model",
    "enum.TurnSubstate.waiting_question": "Waiting for your answer",
    "enum.UncoveredWhy.denied": "on the deny-read list",
    "enum.UncoveredWhy.expect_unknown": "its expected content is unknown",
    "enum.UncoveredWhy.outside_root": "outside the workspace",
    "enum.UncoveredWhy.preimage_missing": "earlier content was not saved",
    "enum.UncoveredWhy.skipped_large": "too large to back up",
    "enum.UncoveredWhy.unknown": "cannot be done",
    "enum.Ungated.background_tasks": "its background tasks",
    "enum.Ungated.extensions": "its extensions",
    "enum.Ungated.hooks": "its hooks",
    "enum.Ungated.mcp_servers": "MCP servers it configures itself",
    "enum.Ungated.other": "other entry points",
    "enum.Ungated.own_rules": "calls allowed by its own permission rules (Kraka is not asked)",
    "enum.Ungated.plugins": "its plugins",
    "enum.Ungated.subagents": "its own sub-agents",
    "enum.UpdateSide.client": "this client",
    "enum.UpdateSide.daemon": "the Kraka service",
    "enum.UpgradeState.committed": "upgrade complete",
    "enum.UpgradeState.draining": "waiting for work to stop",
    "enum.UpgradeState.none": "no upgrade pending",
    "enum.UpgradeState.probation": "trial run",
    "enum.UpgradeState.rolled_back": "rolled back",
    "enum.UpgradeState.staged": "new version ready",
    "enum.UpgradeState.switching": "switching",
    "enum.VoidReason.unknown": "voided",
    "enum.WaitEnd.cancelled": "Cancelled",
    "enum.WaitEnd.expired": "Expired",
    "enum.WaitEnd.resolved": "Answered",
    "enum.WaitEnd.voided": "Voided",
    "enum.WorkspaceTrust.changed": "config changed, confirm again",
    "enum.WorkspaceTrust.trusted": "trusted",
    "enum.WorkspaceTrust.untrusted": "not trusted",
    "enum.WorktreeState.cleaned": "Cleaned up",
    "enum.WorktreeState.ready": "Ready",
    "err.adapter.acp.refused": "This ACP agent refused this request; rephrase it and try again.",
    "err.adapter.acp.turn_failed": "This ACP agent reported that the turn failed.",
    "err.adapter.acp.turn_limit":
      "This ACP agent reached its own limit (output length or request count) and stopped; you can ask it to continue.",
    "err.adapter.answer_failed":
      "The answer could not be sent to {executor}; whether it arrived is unknown.",
    "err.adapter.claude_code.account_blocked": "The Claude Code account cannot be used right now.",
    "err.adapter.claude_code.cli_too_old": "Claude Code is too old. Update it.",
    "err.adapter.claude_code.context_overflow":
      "Claude Code's context is full; compact or rewind, then try again.",
    "err.adapter.claude_code.control_rejected": "Claude Code rejected a control request.",
    "err.adapter.claude_code.turn_failed": "Claude Code reports this turn ended with an error.",
    "err.adapter.claude_code.usage_limit":
      "Claude Code's usage or rate limit is used up{resets_text}.",
    "err.adapter.codex.blocked_by_provider": "The model provider's policy blocked this turn.",
    "err.adapter.codex.context_overflow":
      "Codex's context is full; compact or rewind, then try again.",
    "err.adapter.codex.model_unavailable":
      "The model Codex chose does not exist or is unavailable. Choose another model.",
    "err.adapter.codex.turn_failed": "Codex reports this turn ended with an error.",
    "err.adapter.codex.usage_limit": "Codex's usage, rate or session budget is used up.",
    "err.adapter.compact_failed": "{executor} reports that compaction failed.",
    "err.adapter.fork_failed": "{executor}'s session could not be forked.",
    "err.adapter.frame_oversize": "{executor} sent a message that is too large.",
    "err.adapter.handshake_failed":
      "The handshake with {executor} failed, or it refused a required setting.",
    "err.adapter.handshake_timeout": "Timed out waiting for {executor} to start the session.",
    "err.adapter.inject_failed": "Could not pass the history to {executor}.",
    "err.adapter.native_aborted":
      "{executor} reports its turn was aborted, though Kraka did not ask it to stop.",
    "err.adapter.native_session_busy":
      "This {executor} session is in use by another {executor} process (perhaps one you have open).",
    "err.adapter.native_session_missing": "{executor}'s previous session is gone or unreadable.",
    "err.adapter.not_installed": "Could not find the {executor} executable. Install it first.",
    "err.adapter.not_logged_in": "{executor} reports it is not signed in. Sign in with it.",
    "err.adapter.not_runnable": "{executor} failed to start, or exited before connecting.",
    "err.adapter.opencode.execution_failed": "OpenCode reports this run ended with an error.",
    "err.adapter.opencode.execution_lost": "OpenCode stopped running without reporting an end.",
    "err.adapter.opencode.provider_limit":
      "OpenCode's model provider is rate limiting or out of quota.",
    "err.adapter.opencode.rules_rejected":
      "OpenCode did not accept the rules, or what it reported back did not match.",
    "err.adapter.opencode.rules_rejected/mismatch":
      "The rules OpenCode reported back do not match those sent.",
    "err.adapter.panicked":
      "The part of Kraka driving {executor} crashed and the turn ended (a Kraka bug).",
    "err.adapter.pi.gate_bypassed":
      "A tool call in Pi ran without going through Kraka's approval, so Pi was ended.",
    "err.adapter.pi.gate_unavailable":
      "Kraka's approval extension cannot load in this Pi, but this conversation's policy requires asking. Update Pi, or choose full access for this conversation.",
    "err.adapter.pi.gate_unavailable/load":
      "Kraka's approval extension cannot load in this Pi version.",
    "err.adapter.pi.turn_failed": "Pi reports this run ended with an error.",
    "err.adapter.probe_failed": "An error occurred while checking {executor}.",
    "err.adapter.protocol_violation":
      "{executor} sent data that breaks its own protocol; cannot continue.",
    "err.adapter.request_gone": "{executor} is no longer waiting for this answer.",
    "err.adapter.rewind_failed": "{executor}'s session could not be rewound.",
    "err.adapter.self_start":
      "{executor} started working on its own after reconnecting and did not stop in time, so it was ended; your input was not sent and can be retried.",
    "err.adapter.submit_rejected": "{executor} rejected this input.",
    "err.adapter.submit_timeout":
      "No confirmation from {executor} after sending the input; whether it arrived is unknown.",
    "err.adapter.submit_unknown":
      "The connection broke after sending; it is unknown whether {executor} received it.",
    "err.adapter.transport_closed": "The connection to {executor} is closed.",
    "err.adapter.unsupported": "An unsupported internal operation was called (a Kraka bug).",
    "err.adapter.version_unreadable": "Could not read the {executor} version.",
    "err.adapter.wrong_phase": "An internal call was made at the wrong time (a Kraka bug).",
    "err.approval.already_resolved": "This approval was already {decision_text} on {by_device}.",
    "err.approval.not_found": "This approval does not exist.",
    "err.approval.scope_exceeds_max":
      'This request can be remembered at most for "{max_scope_text}".',
    "err.auth.daemon_identity_mismatch":
      "The Kraka service identity for this environment changed (recorded {expected_prefix}, now {got_prefix}); did not connect. Trust the new identity only after verifying it.",
    "err.auth.daemon_proof_invalid":
      "The service could not prove it is the Kraka service; disconnected.",
    "err.auth.device_expired": "This device (or share link) has expired.",
    "err.auth.device_revoked": "This device was revoked. Pair it again to keep using it.",
    "err.auth.local_only": "This can only be done on the computer running Kraka.",
    "err.auth.peer_rejected": "The connection was refused.",
    "err.auth.proof_invalid":
      "Kraka did not accept this device's proof. For a device of this computer that is a defect: please report it rather than registering again. A device paired from elsewhere has to be paired again.",
    "err.auth.register_not_allowed": "This device cannot register automatically. Use pairing.",
    "err.auth.required": "The connection has not finished authenticating.",
    "err.auth.restricted_constraint": "A device with restricted permission cannot do this.",
    "err.auth.restricted_constraint/approval_in_sandbox":
      "This request goes outside the sandbox or is high risk, so a restricted device can only deny it. Answer on a device with full permission to allow it.",
    "err.auth.restricted_constraint/conv_enforced":
      "This conversation's executor has no enforced sandbox, or it uses full access, so a restricted device cannot drive it.",
    "err.auth.restricted_constraint/executor_enforced":
      "The chosen executor has no enforced sandbox, so a restricted device cannot use it; restricted devices also cannot change policy.",
    "err.auth.restricted_constraint/worktree_clean":
      "This worktree has uncommitted changes, so a restricted device cannot remove it.",
    "err.auth.scope_denied": "This share only gives access to its one conversation.",
    "err.auth.throttled":
      "Too many devices were registered or paired in the last hour. Try again in about {retry_after_min} minutes.",
    "err.auth.tier_insufficient": "This device's permission level is not enough for this.",
    "err.binding.already_open": "Internal state is inconsistent (a Kraka bug).",
    "err.binding.executor_disabled": "This executor is turned off.",
    "err.binding.executor_unavailable": "This executor cannot be started right now.",
    "err.binding.executor_unavailable/disabled": "This executor is disabled in settings.",
    "err.binding.executor_unavailable/not_installed": "This executor is not installed.",
    "err.binding.executor_unavailable/not_logged_in": "This executor is not signed in.",
    "err.binding.executor_unavailable/probe_failed": "This executor failed its checks.",
    "err.binding.handoff_required": "The executor was changed without a handoff (a Kraka bug).",
    "err.binding.native_session_in_use":
      "This native session is already used by another conversation.",
    "err.binding.not_open": "No executor is handling this conversation; choose one.",
    "err.binding.unresponsive":
      "This executor's previous process has not ended yet, so a new one cannot start. Try later or switch executors.",
    "err.binding.unsupported": "This executor cannot do this.",
    "err.binding.unsupported/context_authority":
      "An external agent holds its own context, so Kraka cannot switch its model.",
    "err.binding.unsupported/image_input": "This executor (or model) does not accept images.",
    "err.binding.unsupported/manual_compact": "This executor does not support manual compaction.",
    "err.binding.unsupported/native_rewind":
      "This agent's session cannot be rewound, so retry and edit are unavailable; rewind the conversation and send again.",
    "err.binding.unsupported/plan_mode": "This executor does not support plan mode.",
    "err.binding.unsupported/step_addressing": "External agents have no model steps to inspect.",
    "err.binding.untrusted_workspace":
      "This workspace is not trusted (or its config changed), so this executor cannot start here. Confirm trust or choose another executor.",
    "err.binding.version_blocked":
      "This executor version is marked unsupported by Kraka. Use another version.",
    "err.checkpoint.not_found": "No such checkpoint, or that turn has none.",
    "err.checkpoint.path_not_covered": "This path is not covered by the checkpoint.",
    "err.checkpoint.pending":
      "The previous turn's checkpoint is still being captured. Try again later.",
    "err.checkpoint.unavailable":
      "This checkpoint is unavailable (incomplete, abandoned, expired, or the data was reset).",
    "err.code.deadlock":
      "The script waited on a promise nothing could settle and was stopped. Earlier calls keep their effects.",
    "err.code.engine_changed":
      "An upgrade of Kraka changed its script engine, so the earlier script cannot be resumed.",
    "err.code.fuel_exhausted":
      "The script used up its computation limit and was stopped. Calls made before that keep their effects.",
    "err.code.memory_exceeded":
      "The script went over its memory limit and was stopped. Calls made before that keep their effects.",
    "err.code.nested_limit":
      "The script reached the limit on calls one script may make and was stopped. Earlier calls keep their effects.",
    "err.code.not_resumable": "That script cannot be resumed.",
    "err.code.not_resumable/gone":
      "That script's record is no longer complete (part was cleaned up or removed), so it cannot be resumed.",
    "err.code.not_resumable/not_found": "This conversation has no such script to resume.",
    "err.code.not_resumable/not_interrupted":
      "That script was not interrupted, so there is nothing to resume.",
    "err.code.not_resumable/other_binding":
      "That script ran before the current executor or model took over, so it cannot be resumed.",
    "err.code.not_resumable/resumed":
      "That script was already resumed once; resume the latest one instead.",
    "err.code.replay_diverged":
      "When resumed, the script issued a call that differs from the recorded one; that call and later ones did not run.",
    "err.code.source_too_large": "The script is longer than the limit and did not run.",
    "err.code.syntax_error": "The script has a syntax error and did not run.",
    "err.code.threw":
      "The script stopped on an uncaught error. Calls made before that keep their effects.",
    "err.command.not_found": "No such command.",
    "err.context.summary_invalid":
      "Compaction produced no summary, so the turn ended without compacting.",
    "err.context.window_exceeded":
      "The next request does not fit the model's context, and compaction cannot help. Compact manually, rewind or fork earlier, switch to a model with a larger window, or shorten this input.",
    "err.conv.export_unsupported": "This conversation cannot be exported right now.",
    "err.conv.export_unsupported/busy": "This conversation is busy; the export will retry shortly.",
    "err.conv.file_unreadable": "Cannot read this path.",
    "err.conv.file_unwritable": "Cannot write to this path.",
    "err.conv.file_unwritable/exists": "The target already exists and was not overwritten.",
    "err.conv.fork_target_invalid": "Cannot fork from here.",
    "err.conv.fork_target_invalid/not_ended":
      "This turn has not ended, so you cannot fork from it.",
    "err.conv.fork_target_invalid/withdrawn":
      "This turn was withdrawn, so you cannot fork from it.",
    "err.conv.import_conflict": "The history in this file does not match what is already here.",
    "err.conv.import_exists":
      "A conversation in this file exists (or existed) here, so it cannot be imported again.",
    "err.conv.import_invalid": "This file failed validation and cannot be imported.",
    "err.conv.import_too_large": "The file exceeds the import limit.",
    "err.conv.import_unsupported": "This version of Kraka cannot import this file.",
    "err.conv.imported_readonly":
      "This is an imported archive: you can view, search, fork, re-export or delete it.",
    "err.conv.jobs_running":
      "This conversation, or a sub-agent moving with it, still has jobs running. Stop them before moving.",
    "err.conv.meta_invalid": "This conversation setting cannot be set that way.",
    "err.conv.not_found": "This conversation does not exist or was deleted.",
    "err.conv.not_relocatable":
      "A sub-agent's conversation or an imported archive cannot be moved.",
    "err.conv.readonly": "This conversation is read-only and cannot continue.",
    "err.conv.readonly/damaged":
      "This conversation failed its integrity check and is read-only. You can run krakad --repair.",
    "err.conv.readonly/frozen":
      "This conversation has data this version cannot read and is read-only. Update Kraka.",
    "err.conv.redact_target_invalid":
      "This content cannot be removed this way, or too much was selected at once.",
    "err.conv.ref_invalid": "The referenced position does not exist.",
    "err.conv.relocate_incomplete":
      "The new worktree exists, but the conversation has not moved{cause_text}. Resend to continue, or undo the changes taken along.",
    "err.conv.relocate_same": "The conversation is already in this workspace.",
    "err.conv.relocation_boundary":
      "This turn is from before the conversation's latest move, so rewind, retry and resend cannot reach it. Fork from it.",
    "err.conv.retained":
      "This conversation was deleted; its content is kept only because forks still reference it.",
    "err.conv.rewind_target_invalid": "Cannot rewind to this turn.",
    "err.conv.rewind_target_invalid/already_rewound": "This turn was already rewound.",
    "err.conv.rewind_target_invalid/not_ended":
      "This turn has not ended, so you cannot rewind to before it.",
    "err.conv.rewind_target_invalid/not_started": "This turn has not started; withdraw it instead.",
    "err.conv.rewind_target_invalid/withdrawn": "This turn was withdrawn.",
    "err.conv.rollback_pending":
      "The file rollback is still running; the conversation rewind is waiting for it.",
    "err.conv.turn_active":
      "This conversation (or one of its sub-agents) still has a turn running or queued. Stop it or wait for it to finish.",
    "err.conversation.broader_policy":
      "The target conversation has a broader policy than this one, so the agent may neither read it nor send to it.",
    "err.conversation.not_found": "This project has no such top-level conversation.",
    "err.conversation.not_root":
      "A sub-agent's conversation cannot act on top-level conversations.",
    "err.cred.endpoint_invalid":
      "The credential's host is missing where required, or set where not allowed.",
    "err.cred.login_failed": "Sign-in did not succeed. Start again.",
    "err.cred.login_failed/access_denied": "You did not grant access at the provider.",
    "err.cred.login_failed/client_mismatch":
      "This sign-in does not match the original registration and was not used.",
    "err.cred.login_failed/plan_usage_not_granted":
      "Permission to use your plan was not granted. Sign in again and agree, or use an API key.",
    "err.cred.login_failed/provider_error": "The provider reported an error.",
    "err.cred.login_failed/registration_incomplete":
      "Registration was incomplete: paste the entire address from the browser's address bar.",
    "err.cred.login_failed/state_mismatch":
      "The sign-in callback did not match this sign-in and was ignored.",
    "err.cred.login_not_open": "This sign-in has ended or expired. Start again.",
    "err.cred.login_pending": "Still waiting for authorization to complete.",
    "err.cred.login_unsupported": "This provider has no such sign-in method.",
    "err.cred.needs_login": "This credential cannot be used right now; sign in again.",
    "err.cred.needs_login/client_invalid":
      "The app registration for this sign-in is no longer valid. Sign in again.",
    "err.cred.needs_login/refresh_rejected":
      "The provider no longer accepts this sign-in. Sign in again.",
    "err.cred.needs_login/scope_lost": "The sign-in's permissions changed. Sign in again.",
    "err.cred.needs_login/secret_missing":
      "Its key is no longer on this machine. Remove and re-add it (subscriptions can simply sign in again).",
    "err.cred.needs_login/storage_retired":
      "Its storage location is no longer safe and was cleared. Add it again.",
    "err.cred.not_found": "No such credential.",
    "err.cred.provider_unknown": "Unknown provider, or it does not support API keys.",
    "err.cred.ref_not_allowed": "This credential cannot be referenced here.",
    "err.cred.refresh_failed": "Refreshing the sign-in did not succeed yet; it will retry.",
    "err.cred.secret_invalid": "The key format is invalid.",
    "err.cred.store_failed":
      "The place that stores keys cannot be opened right now (keychain locked, or the file cannot be read or written).",
    "err.daemon.bundle_invalid": "The bundled service program is unusable. Reinstall the client.",
    "err.daemon.busy": "The Kraka service is busy (or the data directory is in use).",
    "err.daemon.current_missing":
      "Kraka's data directory is not there, or its installed version is missing, and the command line does not create either. Install Kraka or start the Kraka service on that data directory first, or point --home or KRAKA_HOME at an existing one.",
    "err.daemon.diag_failed": "The diagnostics bundle could not be created.",
    "err.daemon.diag_scrub_failed":
      "One file was left out of the diagnostics bundle because it could not be filtered.",
    "err.daemon.elevated":
      "Run as a normal user; Kraka does not install with administrator rights.",
    "err.daemon.endpoint_untrusted":
      "The Kraka service's local endpoint is not safe (not yours, a link, or too permissive); did not connect.",
    "err.daemon.home_rejected": "The data directory location is not accepted. Choose another.",
    "err.daemon.manager_unavailable": "The system service manager is not reachable right now.",
    "err.daemon.not_coming_up": "The Kraka service will not start, even after one repair.",
    "err.daemon.not_running": "The Kraka service is not running.",
    "err.daemon.profile_invalid":
      "This data profile name is invalid, already exists, or does not exist.",
    "err.daemon.purge_failed": "Purging the data did not finish.",
    "err.daemon.registration_denied":
      "The background service registration was blocked by the system or by you. Allow it again as shown.",
    "err.daemon.stage_failed": "Preparing the installation did not finish.",
    "err.daemon.stage_failed/lock_timeout":
      "Another installation is in progress; retrying shortly.",
    "err.daemon.startup_file_invalid":
      "The startup file daemon.toml could not be parsed, so Kraka is in safe mode. Fix it and restart.",
    "err.daemon.unresponsive": "The Kraka service is not responding.",
    "err.device.full_needs_local":
      "Giving this device full permission must be confirmed on the computer running Kraka.",
    "err.device.key_store_busy":
      "Another Kraka command is holding the device registry. Try again shortly.",
    "err.device.key_store_untrusted":
      "The command line did not use its folder of device keys: something in it cannot be trusted.",
    "err.device.key_store_untrusted/link":
      "{path} is a link, so the command line did not use it as its folder of device keys. Set KRAKA_CLI_STATE to a real folder.",
    "err.device.key_store_untrusted/lookup_failed":
      "The command line could not tell whether the group that may write in {path} is yours alone, so it did not keep its device keys there. Run `chmod g-w,o-w {path}`, or set KRAKA_CLI_STATE to a folder elsewhere.",
    "err.device.key_store_untrusted/not_a_dir":
      "{path} is not a folder, so the command line could not keep its device keys there. Set KRAKA_CLI_STATE to a folder.",
    "err.device.key_store_untrusted/not_owned":
      "{path} belongs to another user, who could change the way to the device keys, so the command line did not keep them there. Set KRAKA_CLI_STATE to a folder of your own.",
    "err.device.key_store_untrusted/writable_by_others":
      "{path} can be changed by another user, so the command line did not keep its device keys there. Run `chmod g-w,o-w {path}`, or set KRAKA_CLI_STATE to a folder elsewhere.",
    "err.device.not_active": "This device does not exist, was revoked, or expired.",
    "err.device.share_tier_fixed":
      "A share device's permission cannot change; to give more, pair a device.",
    "err.exec.already_started": "Already started (internal).",
    "err.exec.intent_mismatch": "Execution did not match the recorded intent (a Kraka bug).",
    "err.exec.job_limit":
      "This conversation has reached its background job limit; the job did not start.",
    "err.exec.job_not_found": "No such job in this conversation.",
    "err.exec.job_not_running": "This job has already ended.",
    "err.exec.job_not_stoppable": "This job was observed, and this agent offers no way to stop it.",
    "err.exec.job_output_unavailable": "This job has no readable output.",
    "err.exec.launcher_failed":
      "The command could not start (sandbox or process isolation failed).",
    "err.exec.memory_limit": "The command exceeded its memory limit and was ended.",
    "err.exec.not_ended": "The execution unit is still running (internal).",
    "err.exec.output_limit": "The command's output exceeded the limit and it was ended.",
    "err.exec.port_not_owned": "This port is not being listened on by this process.",
    "err.exec.request_invalid": "The execution request was invalid (internal).",
    "err.exec.spawner_unavailable": "Cannot start new commands right now.",
    "err.exec.spawner_unavailable/unit_limit":
      "Too many commands are running. Try again when one finishes.",
    "err.exec.stream_closed": "The connection to this process is closed.",
    "err.exec.ticket_expired": "The execution preparation expired (internal).",
    "err.exec.too_many_units": "This turn has reached its limit of concurrent commands.",
    "err.exec.unit_not_found": "The execution unit does not exist (internal).",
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
    "err.fs.busy": "The file is in use.",
    "err.fs.denied":
      "The operating system refused: the sandbox or file permissions do not allow it.",
    "err.fs.helper_unavailable": "The file helper could not start; it will retry next time.",
    "err.fs.io": "A file read or write failed.",
    "err.fs.no_space": "Not enough disk space or quota.",
    "err.fs.not_a_dir": "The target is not a directory.",
    "err.fs.not_a_file": "The target is not a regular file.",
    "err.fs.not_found": "The file or its directory does not exist.",
    "err.fs.path_invalid": "The path is invalid.",
    "err.fs.pattern_invalid": "The pattern or regular expression is invalid.",
    "err.fs.protocol": "The file helper protocol failed (a Kraka bug).",
    "err.fs.session_stale": "The file helper restarted (internal).",
    "err.fs.stale": "This file was changed elsewhere. Reload it before editing.",
    "err.fs.symlink_loop": "The symbolic links loop or nest too deeply.",
    "err.fs.timeout": "The file operation timed out; a write may have partly happened.",
    "err.fs.too_large": "This exceeds the operation's limit.",
    "err.generic.expired": "This has expired.",
    "err.generic.final": "Something went wrong, and this did not complete.",
    "err.generic.retryable": "Something went wrong. Retrying.",
    "err.git.auth_required":
      "The remote requires credentials, and the credential helper could not provide them.",
    "err.git.branchExists": "A branch with that name already exists",
    "err.git.branchUnavailable": "That branch is unavailable or checked out elsewhere",
    "err.git.branch_checked_out": "This branch is checked out in another worktree.",
    "err.git.branch_exists": "This branch already exists.",
    "err.git.busy": "The repository is busy with another operation.",
    "err.git.detached_head": "Not currently on any branch.",
    "err.git.dirty": "Uncommitted changes are in the way. Commit or stash them first.",
    "err.git.failed": "The git operation failed.",
    "err.git.filter_required":
      "These files are managed by a content filter (such as LFS), which Kraka does not run, so they cannot be committed here. Commit in a terminal, or stage them and commit the staged changes.",
    "err.git.identity_missing": "No committer name and email are configured.",
    "err.git.invalidRef": "That is not a valid branch name",
    "err.git.localChanges": "There are uncommitted changes; commit or revert them first",
    "err.git.merge_target_missing": "The workspace to merge into no longer exists.",
    "err.git.no_operation": "No merge or rebase is in progress.",
    "err.git.notFastForward": "The branch has diverged and cannot be fast-forwarded",
    "err.git.not_a_managed_worktree": "This is not a worktree created by Kraka.",
    "err.git.not_a_repo": "This workspace is not a git repository.",
    "err.git.not_installed": "No usable git on this machine (missing or too old).",
    "err.git.nothing_to_commit": "Nothing to commit.",
    "err.git.observationFailed": "The repository state could not be read",
    "err.git.operation_in_progress":
      "A merge or rebase is unfinished in the repository. Finish or abort it first.",
    "err.git.pr_exists": "This branch already has a pull request.",
    "err.git.pr_failed": "Creating the pull request failed.",
    "err.git.pr_unsupported_host": "Could not tell which code hosting platform the remote is.",
    "err.git.push_rejected": "The remote rejected the push.",
    "err.git.ref_invalid": "The branch name is invalid.",
    "err.git.ref_not_found": "The branch or ref does not exist.",
    "err.git.remote_not_found": "No such remote.",
    "err.git.remote_unreachable": "Could not reach the remote.",
    "err.git.repositoryUnavailable": "This directory is not a usable git repository",
    "err.git.timeout":
      "The git operation timed out and was ended; the repository may be mid-operation. Please check it.",
    "err.git.unsafe_config":
      "This repository's git config names programs to run ({keys}). Kraka will not run them or run git here. Remove these settings.",
    "err.git.upstreamUnavailable": "This branch has no upstream to pull from",
    "err.git.workspace_busy": "A turn is running in this workspace. Wait for it to finish.",
    "err.git.worktree_limit":
      "This project reached its limit of worktrees created by Kraka. Remove unused ones.",
    "err.git.worktree_root_unusable":
      "The worktree directory is unusable. Change the git.worktree_root setting.",
    "err.grant.invalid": "The grant is invalid (a Kraka bug).",
    "err.grant.not_active": "This grant is no longer in effect (revoked, expired or used up).",
    "err.grant.not_found": "This grant does not exist.",
    "err.grant.not_grantable": "This kind of permission cannot be remembered at this scope.",
    "err.handoff.already_started":
      "The new executor has already started, so the handoff cannot be undone; you can hand off back.",
    "err.handoff.blocker_unresolved": "The loss list has items you must decide on first.",
    "err.handoff.not_pending": "This handoff is no longer waiting to be delivered.",
    "err.handoff.notes_too_large":
      "The note is too long for this size tier (about {max} tokens at most). Shorten it or choose a larger tier.",
    "err.handoff.pending": "A handoff is already waiting to be delivered. Cancel it or wait.",
    "err.handoff.preview_stale": "The conversation changed after the preview. Preview again.",
    "err.handoff.recall_denied": "A history lookup connection was refused.",
    "err.handoff.recall_out_of_range": "The requested history is outside this conversation.",
    "err.handoff.recall_quota_exceeded": "This turn has reached its history lookup limit.",
    "err.handoff.recall_unavailable": "No turn is running, so history lookup is unavailable.",
    "err.handoff.source_invalid": "This conversation has no executor to hand off from.",
    "err.handoff.target_invalid": "Cannot hand off to this target.",
    "err.hook.turn_blocked": "A hook blocked this turn (or failed and is set to block).",
    "err.import.item_not_applicable": "This item cannot be imported (the target already exists).",
    "err.import.item_not_found": "An item to import is no longer there. Scan again.",
    "err.interject.no_running_turn": "No turn is running, so this will be sent as a new input.",
    "err.interject.turn_stopping":
      "This turn is stopping and takes no more interjections; you can queue it for the next turn.",
    "err.interject.unsupported": "This agent does not support interjections.",
    "err.internal.commit_failed":
      "Kraka had an internal error while saving (a bug); this was not saved. You can export a diagnostics bundle to report it{ref_text}.",
    "err.internal.error":
      "Kraka had an internal error (a bug). You can export a diagnostics bundle to report it{ref_text}.",
    "err.internal.unmapped_rule":
      "Kraka had an internal error (a bug). You can export a diagnostics bundle to report it{ref_text}.",
    "err.kernel.call_limit":
      "The model called more tools in one reply than allowed; the extra calls were not run.",
    "err.kernel.contract_violation":
      "This turn ended because it broke execution rules (a Kraka bug).",
    "err.kernel.no_progress":
      "The model produced nothing usable for several steps, so the turn ended. Rephrase, switch models, or raise the output limit.",
    "err.kernel.output_blocked":
      "The provider's content filter cut off the output, so the turn ended.",
    "err.kernel.panicked": "This turn's worker crashed and the turn ended (a Kraka bug).",
    "err.kernel.port_timeout": "An internal call timed out.",
    "err.kernel.revoked": "This turn was revoked (internal).",
    "err.log.blob_gone": "This content was deleted or cleaned up and cannot be retrieved.",
    "err.log.blob_missing": "Referenced content is missing. Upload it again.",
    "err.log.damaged":
      "This record failed its integrity check and is read-only. You can run krakad --repair.",
    "err.log.draft_invalid": "An internal write was malformed (a Kraka bug).",
    "err.log.draining": "Kraka is preparing to stop or upgrade and accepts no new work.",
    "err.log.fenced": "This executor no longer handles this conversation.",
    "err.log.file_busy": "The file is in use. Try again later.",
    "err.log.file_invalid":
      "This is not a readable Kraka conversation file, or it is from a newer version.",
    "err.log.frozen":
      "This record has data this version cannot read; it is read-only. Update Kraka.",
    "err.log.idem_conflict": "The same command was sent with different content (a client bug).",
    "err.log.intervened": "Things just changed. Check the current state and try again.",
    "err.log.kind_gated":
      "This kind of record can be written only after the data upgrade completes.",
    "err.log.not_found": "The record does not exist.",
    "err.log.not_permitted": "An internal write was refused (a Kraka bug).",
    "err.log.registry_invalid":
      "This Kraka build failed its built-in table check (a build bug) and is in safe mode.",
    "err.log.removed": "This conversation was deleted.",
    "err.log.rule_violation": "This write breaks a rule.",
    "err.log.too_large": "The content exceeds the size limit.",
    "err.log.unknown_kind": "This version does not recognize this kind of record (a Kraka bug).",
    "err.log.unsupported": "This storage does not support this operation.",
    "err.mcp.auth_required":
      "This MCP server requires sign-in (authorization server: {issuer_host}).",
    "err.mcp.auth_unsupported": "Kraka cannot use this server's authorization method.",
    "err.mcp.input_required":
      "This tool asked for extra input, which Kraka does not support yet; the call did not complete.",
    "err.mcp.login_not_applicable": "This server does not need or support sign-in.",
    "err.mcp.protocol": "The MCP server's reply broke the protocol.",
    "err.mcp.secret_in_config":
      "The MCP server config contains a plain-text secret. Reference a stored credential instead.",
    "err.mcp.server_id_invalid":
      "This name is not allowed (it cannot start with kraka_ or contain two underscores in a row).",
    "err.mcp.server_not_found": "No such MCP server.",
    "err.mcp.server_unavailable": "This MCP server is not ready.",
    "err.mcp.start_failed": "The MCP server failed to start or exited.",
    "err.mcp.timeout": "The MCP call timed out; whether it ran is unknown.",
    "err.mcp.tool_not_found": "This MCP server has no such tool.",
    "err.mcp.transport": "The MCP connection broke mid-call; whether it ran is unknown.",
    "err.mcp.url_not_allowed": "This address or authentication setting is not allowed.",
    "err.memory.disabled":
      "Memory cannot be written here (memory is off, the workspace is untrusted, or this is a sub-agent's conversation).",
    "err.memory.invalid_name": "The memory name is not valid.",
    "err.memory.not_found": "This memory does not exist.",
    "err.memory.scope_full": "This memory scope is full. Delete some first.",
    "err.memory.secret_detected":
      "The content looks like it contains a secret, so it was not saved.",
    "err.memory.stale": "This memory just changed. Reload it before editing.",
    "err.memory.too_large": "This memory is too long.",
    "err.net.blocked_address":
      "The target is a local, private or metadata address and is not allowed.",
    "err.net.connect_failed": "The connection or TLS failed.",
    "err.net.content_unsupported":
      "The fetched content is not text and was not passed to the model.",
    "err.net.http_status": "The server returned an error status (HTTP {status}).",
    "err.net.resolve_failed": "Could not resolve the domain ({host}).",
    "err.net.timeout": "The fetch timed out.",
    "err.net.url_invalid": "The address is invalid, or not http/https.",
    "err.pack.fetch_failed": "Could not fetch the data pack update; it will try again later.",
    "err.pack.online_disabled": "Online data pack updates are turned off.",
    "err.pack.rejected": "A data pack was rejected.",
    "err.pack.version_unavailable": "This data pack version is not on this machine.",
    "err.pair.claim_inconsistent":
      "The other side's replies did not match, so this pairing was abandoned. Start again.",
    "err.pair.claim_refused":
      "Pairing did not succeed. Generate a new pairing code on a paired device.",
    "err.pair.entrypoint_unavailable":
      "Cannot start pairing or sharing now: remote access is off, or no entry point is enabled.",
    "err.pair.expired": "This pairing expired. Start a new one.",
    "err.pair.not_open": "This pairing has ended or does not exist.",
    "err.pair.too_many_open": "Too many pairings in progress. Cancel some or let them expire.",
    "err.policy.preset_unavailable":
      "This conversation's policy cannot be enforced on this executor, and Kraka will not loosen it for you. Choose an available preset for this conversation, or another executor.",
    "err.port.already_allowed": "This port is already allowed.",
    "err.port.connect_failed": "Could not connect to this port on the machine.",
    "err.port.connect_failed/refused":
      "Nothing is listening on this port (or the sandbox blocks it).",
    "err.port.connect_failed/timeout": "Connecting to this port timed out.",
    "err.port.not_allowed": "This port is not allowed (or the allowance expired).",
    "err.port.reserved": "Kraka itself uses this port, so it cannot be allowed.",
    "err.port.stream_closed": "This forward is closed.",
    "err.port.too_many_forwards": "The forwarding limit was reached.",
    "err.project.in_use": "The project still has conversations, so it cannot be removed.",
    "err.project.not_active": "This project does not exist or was removed.",
    "err.project.not_scratch": "Only a temporary project can be turned into a project.",
    "err.project.round_running": "A conversation in this project is still working. Stop it first.",
    "err.project.scratch_fixed": "The temporary project cannot be renamed or removed.",
    "err.project.thread_count_changed":
      "The number of conversations changed. Check the count and try again.",
    "err.project.version_conflict": "The project changed elsewhere. Try again.",
    "err.proto.cmd_conflict":
      "This command's ID was already used by another (a client bug). Please try again.",
    "err.proto.cmd_outcome_unknown":
      "Kraka restarted during this operation, so how far it got is unknown. Kraka did not redo it. Check the current state before deciding.",
    "err.proto.connection_lost":
      "The connection ended before the answer arrived, so whether this was done is unknown. Running the command again with the same --cmd-id gives its first answer.",
    "err.proto.invalid_params": "The request has an invalid parameter ({path}).",
    "err.proto.invalid_params/too_large":
      "The request exceeds the Kraka service's size limit and was not sent.",
    "err.proto.invalid_request": "The request was malformed (a client bug).",
    "err.proto.method_not_found": "This version of Kraka does not support this ({method}).",
    "err.proto.overloaded": "Kraka is too busy to take this now. Try again shortly.",
    "err.proto.parse_error": "The request was not valid JSON (a client bug).",
    "err.proto.rate_limited": "Too many requests. Retrying shortly.",
    "err.proto.state_invalid": "This cannot be done in the connection's current state.",
    "err.proto.stream_corrupt": "The received data was incomplete or altered and was not saved.",
    "err.proto.unavailable": "The Kraka service cannot do this right now.",
    "err.proto.unavailable/draining":
      "Kraka is preparing to stop or upgrade and will not start new work.",
    "err.proto.unavailable/recovering":
      "The Kraka service is finishing its startup checks. Try again shortly.",
    "err.proto.unavailable/safe_mode":
      "Kraka is in safe mode: you can only view and export diagnostics.",
    "err.proto.unavailable/starting": "The Kraka service is starting. Try again shortly.",
    "err.proto.unavailable/stopping": "The Kraka service is stopping.",
    "err.proto.usage_invalid": "The command line is not valid ({arg}), so nothing was sent.",
    "err.proto.version_unsupported":
      "This client and the Kraka service are incompatible. Please update {update_text}.",
    "err.provider.auth_invalid":
      "The model credential is invalid, revoked, lacks permission, or needs sign-in again.",
    "err.provider.blob_missing": "Content needed for the request could not be read.",
    "err.provider.content_filtered":
      "The request was blocked by a content policy before any output.",
    "err.provider.context_overflow":
      "The input exceeds the model's context window, even after compaction.",
    "err.provider.invalid_request":
      "The provider rejected this request (outdated capability data, or a Kraka bug).",
    "err.provider.model_not_found": "The model does not exist, or this account cannot use it.",
    "err.provider.network": "Could not reach the provider (network problem).",
    "err.provider.overloaded": "The provider is overloaded, even after the maximum retries.",
    "err.provider.payload_too_large": "The request is too large, even after compaction.",
    "err.provider.policy_denied":
      "The provider refused under its policy (client, sign-in method, region or plan). Kraka will not work around it; use an API key or the provider's own agent.",
    "err.provider.protocol": "The provider's response was malformed.",
    "err.provider.quota_exhausted": "The balance, quota or plan usage is used up.",
    "err.provider.rate_limited": "The provider is rate limiting, even after the maximum retries.",
    "err.provider.replay_rejected":
      "The provider rejected some earlier content; compact and retry, or switch models.",
    "err.provider.request_invalid": "Kraka built an invalid request (a Kraka bug).",
    "err.provider.route_invalid":
      "The model connection settings are invalid (provider, endpoint, headers or proxy).",
    "err.provider.rules_unsupported":
      "This conversation's rendering rules are no longer supported by this version. Update Kraka or switch models.",
    "err.provider.server_error": "The provider had an error.",
    "err.provider.switch_blocked":
      "Cannot switch: the history does not fit the new model's window, or some content cannot be carried over. Compact first, then switch.",
    "err.provider.switch_noop": "This is already the current model.",
    "err.provider.timeout": "The provider timed out.",
    "err.provider.unsupported":
      "This model's route lacks a capability this turn needs. Switch models.",
    "err.question.already_answered": "This question has already been settled.",
    "err.question.invalid_answer": "The answer does not fit the question. See the marked items.",
    "err.question.not_found": "This question does not exist.",
    "err.queue.changed": "The queue changed; try again",
    "err.queue.mismatch": "The queue just changed and was redrawn in its current order.",
    "err.queue.not_held": "The queue is not on hold; nothing to release.",
    "err.quota.response_unrecognized":
      "The quota response was not recognized (the provider may have changed it); a Kraka update is needed.",
    "err.range.1000": "Communication between the client and Kraka failed.",
    "err.range.1100": "There is a problem with this device's authentication or permission.",
    "err.range.1200": "Something went wrong while syncing.",
    "err.range.2000": "Something went wrong while saving a record.",
    "err.range.2100": "Kraka's storage had a problem.",
    "err.range.3000": "This conversation cannot be used this way.",
    "err.range.3100": "This turn or queue cannot be used this way.",
    "err.range.3200": "There is a problem with the executor or handoff.",
    "err.range.3300": "Approvals, grants or policy do not allow this.",
    "err.range.4000": "Kraka's execution had a problem.",
    "err.range.4100": "There is a problem with the context.",
    "err.range.4200": "Calling the model failed.",
    "err.range.4400": "The tool call failed.",
    "err.range.4500": "The MCP server had a problem.",
    "err.range.4600": "A sub-agent, hook, skill, memory or import had a problem.",
    "err.range.5000": "The sandbox or network control had a problem.",
    "err.range.5100": "A command or terminal had a problem.",
    "err.range.5200": "The project, workspace, checkpoint or rollback had a problem.",
    "err.range.5300": "git or port forwarding had a problem.",
    "err.range.5400": "Reading or writing a file failed.",
    "err.range.6000": "The external agent had a problem.",
    "err.range.6100": "The external agent had a problem.",
    "err.range.7000": "A credential or sign-in had a problem.",
    "err.range.7100": "Usage or quota had a problem.",
    "err.range.8000": "Remote access, pairing or a device had a problem.",
    "err.range.8100": "The Kraka service, an upgrade or a data pack had a problem.",
    "err.range.8200": "A setting had a problem.",
    "err.range.9000": "Kraka had an internal error (a bug).",
    "err.remote.entrypoint_invalid": "This entry point's settings are invalid.",
    "err.remote.entrypoint_invalid/lan_daemon":
      "A LAN entry point must have its encryption ended by Kraka itself.",
    "err.remote.entrypoint_invalid/listen_conflict":
      "This listen address is already taken by another entry point ({with}).",
    "err.remote.entrypoint_invalid/plain_needs_loopback":
      "An unencrypted listener must be on the loopback address.",
    "err.remote.entrypoint_invalid/tls_files_missing":
      "The certificate or private key file is missing.",
    "err.remote.entrypoint_not_found": "No such entry point.",
    "err.remote.entrypoint_url_in_use": "Another entry point already uses this address.",
    "err.remote.env_unknown": 'There is no environment named "{name}".',
    "err.remote.identity_unavailable":
      "Kraka's identity key file cannot be read or written, so the service cannot start.",
    "err.remote.listen_failed":
      "This entry point could not bind its port (in use, or the address is not on this machine). Kraka will retry.",
    "err.remote.needs_local": "Entry points can only be changed on the computer running Kraka.",
    "err.remote.push_disabled": "Web push is turned off in settings.",
    "err.remote.push_endpoint_invalid": "This browser's push endpoint is not accepted.",
    "err.remote.push_unavailable": "Push subscription is unavailable for now; Kraka will retry.",
    "err.remote.share_expiry_invalid": "The share's expiry is outside the allowed range.",
    "err.remote.share_not_found": "This share no longer exists.",
    "err.remote.tls_unavailable":
      "The certificate or private key cannot be used. Replace the files.",
    "err.remote.tls_unexpected_cert":
      "This remote address presented a different certificate than the one recorded; did not connect. Accept it only after verifying.",
    "err.remote.tls_untrusted":
      "The certificate of this remote address is not trusted; did not connect.",
    "err.remote.tls_untrusted/expired":
      "This remote address's certificate has expired; did not connect.",
    "err.remote.tls_untrusted/name":
      "The name on the certificate does not match this address; did not connect.",
    "err.rollback.cancelled": "This rollback was cancelled.",
    "err.rollback.confirm_required":
      "Rolling back the whole workspace needs your explicit confirmation.",
    "err.rollback.decision_invalid": "This choice does not apply to this path.",
    "err.rollback.hunk_invalid": "This file cannot be handled hunk by hunk.",
    "err.rollback.hunk_stale": "The diff just changed and was reloaded.",
    "err.rollback.in_progress":
      "A rollback in this workspace is not finished. Finish or cancel it first.",
    "err.rollback.item_already_decided": "This path already has a different choice.",
    "err.rollback.item_not_found": "This rollback has no such path ({path}).",
    "err.rollback.item_stale": "This file changed after you decided. Review it again.",
    "err.rollback.not_found": "No such rollback.",
    "err.rollback.nothing_to_do": "There are no changes to roll back.",
    "err.rollback.plan_stale": "The workspace changed after the preview. Preview again.",
    "err.rollback.plan_too_large":
      "This rollback touches too many paths. Roll back to a more recent turn, or raise the limit.",
    "err.rollback.safeguard_failed":
      "The safety snapshot before the rollback failed, so the rollback did not start.",
    "err.rollback.state_invalid": "This cannot be done in the rollback's current state.",
    "err.rollback.undo_unavailable":
      "This rollback cannot be undone (the safety snapshot expired, or it was already undone).",
    "err.rollback.workspace_busy":
      "A turn or job is running in this workspace. Wait or stop it first.",
    "err.sandbox.backend_unsupported":
      "This platform's sandbox cannot express this setup; the command did not run and no weaker sandbox was used.",
    "err.sandbox.spec_too_large":
      "The sandbox setup is too large (too many paths or grants), so the command did not run.",
    "err.sandbox.workspace_unresolved":
      "The workspace root is missing or unresolvable, so the command did not run.",
    "err.setting.constraint_violated":
      "This change conflicts with other settings. Change {keys_text} first.",
    "err.setting.invalid_value": "This value is not valid.",
    "err.setting.not_settable": "This setting must be changed in its dedicated place.",
    "err.setting.scope_not_allowed": "This setting cannot be set at this scope.",
    "err.setting.unknown_key":
      "No such setting (startup settings can only be changed in daemon.toml).",
    "err.skill.not_found":
      "This skill is not available (missing, disabled, untrusted workspace, or not callable by the model).",
    "err.skill.unavailable": "This skill cannot be read right now or has changed.",
    "err.store.closed":
      "Kraka is not accepting writes right now (starting, stopping, or read-only).",
    "err.store.corrupt": "The database file is corrupt. You can run krakad --repair.",
    "err.store.engine_unsupported":
      "The embedded database does not meet requirements (a build bug).",
    "err.store.format_too_new": "The data was written by a newer Kraka. Please update.",
    "err.store.format_too_old":
      "The data format is too old. Upgrade through an intermediate version first.",
    "err.store.full": "The disk is full, so this was not saved. Free some space and try again.",
    "err.store.guard_violation": "Storage blocked an invalid write (a Kraka bug).",
    "err.store.halted":
      "Writing to or reading from disk failed. Kraka stopped writing and is in safe mode. Fix the problem, then restart.",
    "err.store.invalid_data_dir": "This is not a complete Kraka data directory.",
    "err.store.migration_failed":
      "A data migration step failed and was rolled back; the data stays in its previous format.",
    "err.store.unsupported_filesystem":
      "The data directory is on an unsupported file system (such as a network drive). Move it.",
    "err.store.workspace_db_unavailable":
      "Checkpoint data is unavailable right now (being rebuilt). Try operations that need it later.",
    "err.subagent.child_not_found":
      "No sub-agent has this name (never created, or detached by a rewind).",
    "err.subagent.disabled": "Delegation is turned off in settings.",
    "err.subagent.limit": "The delegation limit was reached (concurrent, per request, or depth).",
    "err.subagent.name_taken": "A sub-agent already has this name.",
    "err.subagent.no_capacity":
      "All worker slots are held by turns waiting on replies, so this longest-waiting sub-agent task was withdrawn.",
    "err.subagent.target_unavailable":
      "The executor or model to delegate to is unavailable right now.",
    "err.subagent.tool_unavailable": "This tool is not available in a sub-agent's conversation.",
    "err.subagent.worktree_unavailable": "A separate working copy could not be provided.",
    "err.sync.not_subscribed": "Sync state is out of step. Resyncing.",
    "err.sync.scope_invalid": "The requested content does not exist.",
    "err.sync.scope_unavailable": "This content is still being prepared. Retrying shortly.",
    "err.sync.too_large": "Too much was requested at once (a client bug).",
    "err.sync.too_many_subscriptions": "Too many conversations are open. Close a few.",
    "err.term.generation_mismatch":
      "The terminal's shell was restarted, so this input was not delivered.",
    "err.term.input_overflow": "Too much input is waiting for the terminal. Try again shortly.",
    "err.term.limit": "The terminal limit was reached. Close one first.",
    "err.term.not_found": "This terminal does not exist or was closed.",
    "err.term.spawn_failed": "Could not open the terminal.",
    "err.timer.limit":
      "This conversation already has the most pending timers allowed, so no new one was set.",
    "err.timer.too_far": "The time is further ahead than allowed, so the timer was not set.",
    "err.tool.denied": "This call was denied.",
    "err.tool.input_invalid": "The tool's arguments were invalid.",
    "err.tool.match_failed":
      "The text to replace was not found or not unique; nothing was written.",
    "err.tool.no_change": "This edit would change nothing, so it was not run.",
    "err.tool.not_nestable": "This tool cannot be called from a script, only directly.",
    "err.tool.not_text": "This file is not text.",
    "err.tool.patch_invalid": "The patch is malformed; nothing was written.",
    "err.tool.patch_partial":
      "The patch was only partly applied: some files changed, one failed, the rest were untouched.",
    "err.tool.plan_timeout": "The tool was not ready in time and did not run.",
    "err.tool.target_exists": "The target file already exists; nothing was written.",
    "err.tool.target_unseen": "The file has not been fully read yet, so it was not overwritten.",
    "err.tool.unknown": "The model called a tool that does not exist.",
    "err.turn.already_ended": "This turn has already ended.",
    "err.turn.already_stopping": "This turn is already stopping.",
    "err.turn.continue_target_invalid": "This turn cannot be continued.",
    "err.turn.input_invalid":
      "This input is not acceptable (empty, or containing content this executor does not take).",
    "err.turn.input_invalid/too_large":
      "This input is too large: recorded, it would take {bytes, bytes}, and at most {max_bytes, bytes} can be recorded. Shorten it, or send it as several inputs.",
    "err.turn.not_active":
      "This turn has not started or has already ended; there is nothing to stop.",
    "err.turn.not_found": "This turn does not exist in this conversation.",
    "err.turn.not_queued":
      "This turn has already started and cannot be withdrawn; you can stop it.",
    "err.turn.queue_full": "The queue is full (at most {max} items). Wait, or withdraw some.",
    "err.turn.subagent_restricted": "This cannot be done in a sub-agent's conversation.",
    "err.upgrade.fetch_failed":
      "Could not fetch the Kraka update; it will try again when the network is back.",
    "err.upgrade.fetch_failed/not_allowed":
      "The update request broke Kraka's own network rules and was not sent (a bug in Kraka).",
    "err.upgrade.in_progress": "The upgrade is already switching. Try again shortly.",
    "err.upgrade.incompatible":
      "That version cannot open this data, or this client cannot connect to it.",
    "err.upgrade.not_newer": "This version is not newer than the current one.",
    "err.upgrade.nothing_staged": "No upgrade is staged.",
    "err.upgrade.online_disabled": "Online checks for Kraka updates are turned off.",
    "err.upgrade.online_disabled/build": "This build of Kraka has online updates turned off.",
    "err.upgrade.pinned": "The version is pinned. Unpin it first.",
    "err.upgrade.previously_failed":
      "This version failed its trial run last time; choose retry explicitly to try again.",
    "err.upgrade.release_rejected":
      "The fetched update failed verification and was not used; the current version is unaffected.",
    "err.upgrade.release_rejected/bad_signature":
      "The update's signature is invalid, so it was not used. The download may have been tampered with, or the release channel is misconfigured.",
    "err.upgrade.release_rejected/wrong_target":
      "The fetched update is not for this system and was not used.",
    "err.upgrade.selfcheck_failed": "The new version failed its self-check.",
    "err.upgrade.slot_invalid": "The proposed version cannot be used.",
    "err.upgrade.stage_failed": "The downloaded update could not be prepared for installation.",
    "err.upgrade.stage_failed/no_space": "Not enough disk space for the update.",
    "err.upgrade.unavailable":
      "This Kraka is not running from an install slot, so it cannot be upgraded here.",
    "err.usage.query_too_large":
      "This usage query has too many groups. Narrow the time range or use fewer groupings.",
    "err.workspace.change_not_found": "Internal state is inconsistent (a Kraka bug).",
    "err.workspace.change_open": "Internal state is inconsistent (a Kraka bug).",
    "err.workspace.cleaned": "This worktree's directory was cleaned up. Recreate it first.",
    "err.workspace.config_too_large":
      "The repository has too much configuration to confirm trust. Clean up the config files.",
    "err.workspace.in_use": "The workspace still has conversations, so it cannot be removed.",
    "err.workspace.last_in_project":
      "This is the last workspace in the project. To remove it, remove the whole project.",
    "err.workspace.managed_worktree":
      'A worktree created by Kraka must be removed with "Remove worktree".',
    "err.workspace.not_active": "This workspace does not exist or was removed.",
    "err.workspace.other_project": "This workspace does not belong to this project.",
    "err.workspace.path_denied": "This path is on the deny-read list.",
    "err.workspace.path_outside_root": "This path points outside the workspace.",
    "err.workspace.root_invalid": "The root path is invalid (it must be absolute).",
    "err.workspace.root_overlaps":
      "This directory is the same as, or nested with, an existing workspace.",
    "err.workspace.root_unusable":
      "This directory cannot be used as a workspace, or no longer exists.",
    "err.workspace.root_unusable/contains_data_dir":
      "This directory contains Kraka's data directory and cannot be a workspace. Choose a subdirectory, or move the data directory.",
    "err.workspace.root_unusable/contains_state_dir":
      "This directory contains the command line's state directory, where the device keys are, and cannot be a workspace. Choose a subdirectory, or set KRAKA_CLI_STATE to a folder outside it.",
    "err.workspace.root_unusable/git_not_a_dir":
      "This directory's .git is not a directory (as in a worktree added by hand), and this version cannot register it as a workspace yet.",
    "err.workspace.root_unusable/inside_data_dir":
      "This directory is inside Kraka's data directory and cannot be a workspace.",
    "err.workspace.root_unusable/inside_state_dir":
      "This directory is inside the command line's state directory, where the device keys are, and cannot be a workspace.",
    "err.workspace.root_unusable/not_a_dir": "This is not a directory.",
    "err.workspace.root_unusable/not_found": "This directory does not exist.",
    "err.workspace.root_unusable/unreadable": "This directory cannot be read.",
    "err.workspace.scan_failed": "Reading the disk failed during the scan. It will retry.",
    "err.workspace.scan_too_large":
      "The workspace is too large to scan within limits. Check ignore rules or raise the limit.",
    "install.warning.bundle_newer":
      "The service bundled with this client is newer than the one running.",
    "install.warning.bundle_older":
      "The service bundled with this client is older than the one running.",
    "install.warning.home_backed_up":
      "The data directory is in a backed-up location: backups will include conversations and key files.",
    "install.warning.home_missing":
      "This profile's directory is missing, but its registration remains.",
    "install.warning.linger_denied":
      "Could not enable linger for your user: the Kraka service stops when you log out.",
    "install.warning.no_gui_session":
      "This machine has no graphical session; some service features are unavailable.",
    "install.warning.no_sandbox":
      "No sandbox is available on this machine; every kernel command will ask first.",
    "install.warning.pending_reload":
      "The service registration was updated and takes effect at the next start.",
    "install.warning.unknown": "Installation note ({code})",
    "install.warning.unmanaged_ssh":
      "The service was started from an SSH session and is not managed: disconnecting may end it. Consider making it managed and enabling linger.",
    "local.client.client_too_old":
      "This client is not compatible with the Kraka service version; update the client.",
    "local.client.code_reused": "This pairing code was already used. Ask for a new one.",
    "local.client.connection_lost":
      "The connection dropped before this finished; try again after reconnecting.",
    "local.client.daemon_too_old":
      "The Kraka service is too old for this client to connect; update Kraka.",
    "local.client.daemon_unresponsive":
      "The Kraka service is not responding. You can wait, or confirm to end it and start again; that interrupts the work it is doing.",
    "local.client.desktop.bundle_invalid":
      "The service bundled with the desktop app is unusable; reinstall the desktop app.",
    "local.client.desktop.cli_failed":
      "The bundled Kraka command failed. Try again, or export diagnostic information.",
    "local.client.desktop.cli_timeout":
      "The bundled Kraka command did not finish in time. Try again, or export diagnostic information.",
    "local.client.desktop.core_crash_loop":
      "The desktop app's internal process keeps exiting; restart the desktop app.",
    "local.client.desktop.core_unavailable":
      "The desktop app's internal process is restarting; try again shortly. The last command's result is unknown, so please check.",
    "local.client.desktop.desk_dir_foreign":
      "The desktop app's folder is not owned by you, so it did not start, for safety.",
    "local.client.desktop.editor_bad_path":
      "This path is not inside the workspace, so it was not opened.",
    "local.client.desktop.editor_failed": "The editor could not open this file.",
    "local.client.desktop.editor_missing": "This file does not exist.",
    "local.client.desktop.editor_not_found": "The configured editor was not found.",
    "local.client.desktop.editor_remote":
      "This file is on the machine running Kraka, and this device cannot open an editor there.",
    "local.client.desktop.elevated": "Open Kraka normally, not as an administrator.",
    "local.client.desktop.env_already_known":
      "This environment is already in another profile; use that one.",
    "local.client.desktop.forward_bind_failed":
      "The local port could not be bound, so forwarding did not start; try again later.",
    "local.client.desktop.home_inside_desk":
      "The data directory cannot be inside the desktop app's folder; choose another.",
    "local.client.desktop.key_locked":
      "The screen is locked, so the device key cannot be used for now; it reconnects after you unlock.",
    "local.client.desktop.key_role_unsupported":
      "The desktop app had an internal error (a bug); it was recorded in diagnostics.",
    "local.client.desktop.launcher_refused":
      "The desktop app had an internal error (a bug); it was recorded in diagnostics.",
    "local.client.desktop.link_refused": "This link was not opened.",
    "local.client.desktop.meta_bad_key":
      "The desktop app had an internal error (a bug); it was recorded in diagnostics.",
    "local.client.desktop.meta_too_large":
      "The desktop app had an internal error (a bug); it was recorded in diagnostics.",
    "local.client.desktop.sandboxed_package":
      "This desktop app runs as an isolated package (such as Flatpak or Snap) and cannot reach the local service. Use the official package instead.",
    "local.client.desktop.save_canceled": "Saving was canceled.",
    "local.client.desktop.sign_purpose_mismatch":
      "The desktop app refused an improper signing request; it was recorded in diagnostics.",
    "local.client.desktop.update_bad_format":
      "The desktop app update manifest is malformed and was not used.",
    "local.client.desktop.update_bad_signature":
      "The desktop app update's signature is invalid, so it was not used: the download may have been tampered with, or the release channel is misconfigured.",
    "local.client.desktop.update_code_signature":
      "The downloaded update's code signature did not verify and it was not used.",
    "local.client.desktop.update_hash_mismatch":
      "The downloaded update does not match the digest in its manifest and was not used.",
    "local.client.desktop.update_unreachable":
      "Could not check for desktop app updates; will try again next cycle.",
    "local.client.desktop.update_unsupported":
      "The desktop app cannot update itself on this system; download the new version manually.",
    "local.client.desktop.update_wrong_product":
      "The fetched update is not for this desktop app and was not used.",
    "local.client.desktop.view_refused":
      "The desktop app had an internal error (a bug); it was recorded in diagnostics.",
    "local.client.desktop.workspace_unknown": "This workspace was not found.",
    "local.client.env_changed":
      "The Kraka at this location is now a different environment, so the connection is paused. You can create a new record for it or disconnect.",
    "local.client.export_choice_required":
      "Before exporting the log file, choose whether to keep it as is or mask suspected secrets.",
    "local.client.frame_quota":
      "Too many live views at once; this one shows its content only when it finishes.",
    "local.client.history_changed":
      "The data went back to an earlier state: this command's result is unknown and it was not resent. Please check.",
    "local.client.identity_changed":
      "This environment's Kraka identity changed, so the connection is paused. Someone may be impersonating it: trust the new identity only after verifying it (local), or pair again (remote).",
    "local.client.integrity_mismatch":
      "The received file does not match the digest Kraka gave, so it was not saved.",
    "local.client.needs_daemon_update":
      "The connected Kraka service is too old for this; update Kraka.",
    "local.client.needs_pairing":
      "This device is not paired with this Kraka yet (or must pair again).",
    "local.client.not_coming_up":
      "The Kraka service will not start, even after one repair. You can export diagnostic information.",
    "local.client.not_persisted":
      "This device could not record this in-flight command; if the client exits, its result may be impossible to check.",
    "local.client.offline": "Not connected to Kraka, so this cannot be sent.",
    "local.client.pairing_abandoned": "This pairing was abandoned. Start again.",
    "local.client.pairing_abandoned/identity_changed":
      "The other side's identity changed during pairing, so this pairing was abandoned.",
    "local.client.pairing_abandoned/link_fp_mismatch":
      "The fingerprint in the pairing link does not match what the other side presented, so it was not claimed: the link may have been altered, or you reached a different Kraka.",
    "local.client.pairing_abandoned/nonce_changed":
      "After reconnecting, the other side's replies no longer matched, so this pairing was abandoned and the code cannot be reused.",
    "local.client.pairing_refused": "The other side did not accept this pairing.",
    "local.client.pairing_waiting": "Waiting for approval on the host.",
    "local.client.request_too_large": "This exceeds what this device may send, so it was not sent.",
    "local.client.resend_window_passed":
      "This command's result is still unknown after 24 hours, so it will not be resent. Please check.",
    "local.client.scope_denied": "This device is not allowed to view this.",
    "local.client.scope_removed": "It has been deleted.",
    "local.client.storage_full":
      "Kraka's storage on this device is full; this session no longer saves content locally (the display is unaffected).",
    "local.client.stream_broken":
      "The transfer broke off; what arrived is incomplete and was not saved.",
    "local.client.tier_insufficient": "This device's permission level does not allow this.",
    "local.client.tls_mismatch":
      "This address presented a different certificate than the one recorded, so the connection is paused. Accept it only after verifying.",
    "local.client.too_many_subscriptions":
      "Too many conversations and panels are open at once; close some first.",
    "local.generic": "Something went wrong ({name}).",
    "local.threads.conflict": "The conversation changed on another device. Try again.",
    "local.threads.invalid": "That change no longer applies to this conversation.",
    "local.web.a2hs_ios":
      'Tap the Share button at the bottom, choose "Add to Home Screen", then open Kraka from the home screen.',
    "local.web.already_paired": "This browser is already a device of this Kraka ({name}).",
    "local.web.camera_unavailable":
      "No camera is available. Paste the link or enter the pairing code instead.",
    "local.web.catalog_changed": "The saved routes changed while connecting. Try again.",
    "local.web.crypto_unavailable": "This browser cannot create a protected device key.",
    "local.web.insecure_context":
      "Open Kraka with an https address: over plain http to an IP, or with a certificate the browser does not trust, the browser provides neither device keys nor push.",
    "local.web.ios_two_devices":
      "Safari on this iPhone may hold another web device; revoke it if you no longer use it.",
    "local.web.key_unusable":
      "The device key in this browser can no longer be used. Pair again, and revoke the old device from a device with full permission.",
    "local.web.maybe_lost":
      "If this browser was paired before, the browser may have cleared its device key: the old device is still in the device list, so revoke it from a device with full permission.",
    "local.web.origin_mismatch":
      "This page is not served from the address this browser trusts for Kraka. Open Kraka from your host's address.",
    "local.web.pair_bad_code": "The pairing code or link is not in the right format.",
    "local.web.pair_busy": "Another tab is pairing right now.",
    "local.web.pair_other_origin":
      "This link points to another address ({host}). Device keys are stored per address: open it at that address, or enter the pairing code here.",
    "local.web.push_denied":
      "Notifications are blocked by the browser. Allow notifications for Kraka in the browser or system settings.",
    "local.web.push_disabled_by_daemon":
      "Push is turned off in Kraka's settings (a setting for all devices).",
    "local.web.push_disabled_by_daemon/key_unavailable":
      "Push is unavailable right now; try again later.",
    "local.web.push_endpoint_rejected":
      "This browser's push service is not on Kraka's allowed list.",
    "local.web.push_failed":
      "Notifications could not be turned on (a bug in Kraka; it was recorded in diagnostics).",
    "local.web.push_needs_home_screen":
      "On this device, add Kraka to the home screen and open it from there to receive notifications.",
    "local.web.push_notification": "Kraka: something needs your attention",
    "local.web.push_unsupported": "This browser does not support web push.",
    "local.web.reload_pending":
      "This page needs to update. Send or copy what is in the input box first, then reload.",
    "local.web.share_own_device":
      "This browser is already a device of this Kraka; the shared conversation is in your conversation list.",
    "local.web.share_unavailable":
      "This share link was already used or has expired. Ask the person who shared it for a new one.",
    "local.web.storage_unavailable":
      "The browser does not let this site store data (private mode, or storage is full), so the device key cannot be saved.",
    "local.web.unsupported":
      "This browser lacks features Kraka needs ({missing}). Use a newer browser.",
    "notice.adapter.acp.client_method_refused":
      "This ACP agent tried to use files or a terminal directly ({method}); Kraka does not provide these and refused.",
    "notice.adapter.acp.mcp_transport_unsupported":
      "This ACP agent cannot accept the HTTP MCP server {server_id}, so it was not given.",
    "notice.adapter.acp.mcp_unverified":
      "Kraka cannot see whether the {servers} MCP servers given to this ACP agent were installed.",
    "notice.adapter.acp.native_mode": 'This ACP agent is now in its own "{mode}" mode.',
    "notice.adapter.acp.no_once_option":
      'It offers no "just this once" option. Kraka will not choose "always allow" for you, so the answer was sent as a refusal.',
    "notice.adapter.acp.question_declined":
      "This ACP agent asked a question Kraka cannot show, so it was declined.",
    "notice.adapter.acp.question_declined/invalid_answer":
      "The answer did not match the format this ACP agent expects, so it was declined.",
    "notice.adapter.acp.question_declined/url_mode":
      "This ACP agent asked you to fill in information at a web address; Kraka does not forward such requests and declined.",
    "notice.adapter.activity_unrecorded":
      "While Kraka was stopping or upgrading, {events} things the agent did were not recorded.",
    "notice.adapter.claude_code.config_not_applied":
      "Claude Code did not accept this MCP configuration.",
    "notice.adapter.claude_code.mcp_server_failed":
      "The MCP server {server_id} given to Claude Code did not connect ({status}).",
    "notice.adapter.codex.elicitation_declined":
      "An MCP server ({server_id}) asked you for input; Kraka does not support this yet, so it was declined.",
    "notice.adapter.codex.mcp_server_failed":
      "The MCP server {server_id} given to Codex did not connect ({status}).",
    "notice.adapter.codex.server_request_rejected":
      "Codex sent a request Kraka does not handle ({method}); it was answered automatically.",
    "notice.adapter.event_dropped": "Something the agent reported was not recorded ({name}).",
    "notice.adapter.events_after_close":
      "After the session closed, the agent sent {count} more events, which were not recorded.",
    "notice.adapter.flood":
      "The agent sent too much in this turn ({entries} entries recorded); Kraka stopped accepting more.",
    "notice.adapter.opencode.events_missed":
      "The event stream from OpenCode broke; some activity may not have been recorded{backfilled_text}.",
    "notice.adapter.opencode.form_unsupported":
      "OpenCode sent a form Kraka cannot show, so it was cancelled.",
    "notice.adapter.opencode.mcp_server_failed":
      "The MCP server {server_id} given to OpenCode did not connect ({status}).",
    "notice.adapter.pi.input_mutated":
      "A call ({tool}) ran with different arguments than approved: another extension changed them after approval.",
    "notice.adapter.pi.interject_dropped":
      "Stopping discarded {count} interjections that had not been delivered.",
    "notice.adapter.pi.mcp_server_failed":
      "The MCP server {server_id} given to Pi did not connect.",
    "notice.adapter.pi.mcp_server_failed/register":
      "The MCP server {server_id} could not be registered in Pi.",
    "notice.adapter.pi.ui_request_declined":
      "Another Pi extension asked for your input ({method}); it was cancelled automatically.",
    "notice.adapter.recording":
      "Recording: this agent's raw traffic is being recorded to the local recording directory.",
    "notice.agents.mcp_unattached":
      "The delegation tools were not attached, so this executor cannot delegate this time.",
    "notice.agents.reply_delivered":
      "The sub-agent's reply was delivered to the executor that delegated it.",
    "notice.agents.stopped": "You stopped all work under this conversation ({turns} turns).",
    "notice.agents.token_limit":
      "This request reached its token limit ({used, tokens}/{limit, tokens}); no new sub-agents will be started.",
    "notice.agents.wake_skipped":
      "A sub-agent replied, but the main agent was not woken this time.",
    "notice.agents.wake_skipped/limit":
      "A sub-agent replied, but the main agent reached its wake-up limit, so it was not woken.",
    "notice.agents.wake_skipped/tokens":
      "A sub-agent replied, but this request reached its token limit, so the main agent was not woken.",
    "notice.binding.cap_downgraded":
      "This executor did not behave as declared, so Kraka lowered {changes_count} of its capabilities.",
    "notice.binding.native_session_ahead":
      "The native session may contain content Kraka did not record.",
    "notice.binding.native_session_replaced":
      "The previous native session could not be used, so Kraka started a new one and gave it the full handoff.",
    "notice.binding.native_session_replaced/corrupt":
      "The previous native session was unreadable; Kraka started a new one and gave it the full handoff.",
    "notice.binding.native_session_replaced/diverged":
      "The previous native session was changed outside Kraka; Kraka started a new one and gave it the full handoff.",
    "notice.binding.native_session_replaced/gone":
      "The previous native session is gone; Kraka started a new one and gave it the full handoff.",
    "notice.binding.reattach_unverifiable":
      "Kraka cannot tell whether this session was continued elsewhere.",
    "notice.context.nothing_to_compact": "There is nothing to compact.",
    "notice.context.silent_truncation":
      "The provider may have silently truncated the input (estimated {tokens_est, tokens}, it reported {tokens_reported, tokens}).",
    "notice.context.summary_truncated":
      "The compaction summary was truncated and may be incomplete.",
    "notice.conv.imported":
      "This conversation is a read-only archive imported from a file (exported {exported_ts_ms, time}).",
    "notice.cred.revoke_unconfirmed":
      "Could not confirm that {provider_name} disconnected Kraka. Disconnect it in your {provider_name} account settings.",
    "notice.cred.storage_retired":
      "{count} credentials were stored in the system keychain, which is no longer safe on this OS version; they were cleared. Add them again.",
    "notice.daemon.crash_suspect": "Kraka may have crashed during this turn last time.",
    "notice.exec.login_env_unavailable":
      "Your login environment could not be read, so commands run in Kraka's own (cleaned) environment.",
    "notice.ext.command_not_expanded": "The command {name} was not expanded.",
    "notice.ext.config_invalid":
      "The extension config has {diags_count} problems; those items did not take effect.",
    "notice.ext.hook_continue_limit":
      "The hook {hook_id} reached its limit of continue requests ({continues}).",
    "notice.ext.hook_failed": "The hook {hook_id} failed{vetoed_text}.",
    "notice.ext.hook_failed/spawn_failed": "The hook {hook_id} failed to start{vetoed_text}.",
    "notice.ext.hook_failed/timeout": "The hook {hook_id} timed out{vetoed_text}.",
    "notice.ext.repo_config_skipped":
      "The workspace is not trusted (or its config changed), so {items} repository config items were not loaded this turn.",
    "notice.generic.error": "A problem occurred ({code}).",
    "notice.generic.info": "System notice ({code}).",
    "notice.generic.warn": "Attention ({code}).",
    "notice.git.filters_skipped":
      "This repository uses content filters (such as LFS), which Kraka does not run: checkouts are raw stored content, these files cannot be committed through Kraka, and pushes do not upload LFS objects.",
    "notice.git.lock_left":
      "The repository may have leftover lock files ({locks_count}). Please check.",
    "notice.git.worktree_orphans":
      "Found {count} worktree directories that belong to no conversation.",
    "notice.handoff.native_restart":
      "The native session was replaced; Kraka gave the new session the full handoff (about {est_tokens, tokens} tokens). Expand to view it.",
    "notice.handoff.recall_unattached":
      "The history lookup tools were not attached, so this executor cannot look up earlier records this time.",
    "notice.kernel.calls_dropped":
      "The model asked for more than {limit} tool calls at once; the extra calls were not run.",
    "notice.kernel.replay_dropped":
      "This model rejects {count} earlier items, so they were left out of this request.",
    "notice.mcp.tools_changed":
      "The tools of MCP server {server_id} changed: {added_n} added, {removed_n} removed, {changed_n} changed.",
    "notice.pack.pin_unavailable":
      "The pinned data pack {pack} {version} is not on this machine and was not used.",
    "notice.pack.rejected": "The data pack {pack} {version} was rejected.",
    "notice.pair.attempts_exhausted":
      "Someone entered this pairing code wrongly {failures} times, so the pairing was cancelled.",
    "notice.policy.degraded": "The policy was automatically tightened for this executor.",
    "notice.project.scratch_kept":
      "The temporary directory {root} still has files and was left on disk.",
    "notice.question.undelivered": "The answer did not reach the agent.",
    "notice.remote.forwarding_seen":
      "Connections through {entrypoint_name} show forwarding ({header}), which may not match the encryption endpoint you declared.",
    "notice.remote.identity_replaced":
      "Kraka's identity key was newly generated at this start; paired devices must pair again.",
    "notice.repo_config.key_ignored":
      "{keys_count} keys in repository config {path} were ignored (a repository cannot set them).",
    "notice.sandbox.selfcheck_failed":
      "The sandbox self-check failed ({check}), so every command on this machine will ask first.",
    "notice.sandbox.setting_ignored": "Item {index} of setting {key} was ignored.",
    "notice.setting.constraint_fallback":
      "Some settings conflict ({constraint}); the affected settings are using defaults.",
    "notice.setting.startup_key_ignored":
      "{keys_count} startup settings in daemon.toml were ignored; defaults are in use.",
    "notice.setting.value_ignored":
      "{keys_count} setting values were not accepted; defaults are in use.",
    "notice.store.full":
      "The disk is full: Kraka cannot save new content, and some turn endings are not yet recorded. They will be recorded once space is freed.",
    "notice.store.workspace_db_reset":
      "The checkpoint database was corrupt and has been set aside and reset: earlier checkpoints are unavailable and workspaces are rebuilding their baselines. If a rollback was unfinished, its record is lost; please check the workspace.",
    "notice.turn.auto_turn_skipped":
      "A background job finished, but the automatic-turn budget is used up, so it was not handled automatically.",
    "notice.turn.effort_ignored":
      'The reasoning effort "{requested}" is not available on this model; the default was used.',
    "notice.turn.end_unsettled":
      "{unsettled_batches} turn endings are not yet recorded (disk full); they will be recorded once space is freed.",
    "notice.turn.model_override_ignored": "The model requested for this turn was not applied.",
    "notice.turn.model_override_ignored/binding_kind":
      "This kind of executor cannot switch models per turn; this turn kept the previous model.",
    "notice.turn.model_override_ignored/unsupported":
      "This executor does not support the chosen model; this turn kept the previous model.",
    "notice.upgrade.download_rejected":
      "The fetched Kraka version{version_text} failed verification and was not used; the current version is unaffected.",
    "notice.upgrade.download_rejected/bad_signature":
      "The fetched Kraka version{version_text} has an invalid signature and was not used; the current version is unaffected. The download may have been tampered with, or the release channel is misconfigured.",
    "notice.upgrade.download_rejected/incompatible":
      "The fetched Kraka version{version_text} is incompatible with this data and was not used; the current version is unaffected.",
    "notice.upgrade.download_rejected/selfcheck_failed":
      "The fetched Kraka version{version_text} failed its self-check on this machine and was not used; the current version is unaffected.",
    "notice.upgrade.download_rejected/selfcheck_mismatch":
      "The fetched Kraka version{version_text} reported a version that does not match its release manifest (a packaging error) and was not used; the current version is unaffected.",
    "notice.upgrade.download_rejected/slot_conflict":
      "The fetched Kraka version{version_text} differs from the copy of the same version already on this machine, which was not overwritten; the current version is unaffected.",
    "notice.upgrade.download_rejected/too_new":
      "The fetched Kraka version{version_text} uses a format this version does not understand and was not used; the current version is unaffected.",
    "notice.upgrade.download_rejected/wrong_target":
      "The fetched Kraka version{version_text} is not for this system and was not used; the current version is unaffected.",
    "notice.workspace.baseline_failed":
      "The workspace's first backup failed, so changes by commands and external agents cannot be rolled back yet.",
    "notice.workspace.baseline_failed/io":
      "A disk read error stopped the workspace's first backup.",
    "notice.workspace.baseline_failed/no_space":
      "Not enough disk space for the workspace's first backup.",
    "notice.workspace.baseline_failed/too_large":
      "The workspace is too large for its first backup.",
    "notice.workspace.baseline_failed/too_many_entries":
      "The workspace has too many files for its first backup. Check the ignore rules.",
    "notice.workspace.protected_changed":
      "Protected files were created or changed ({paths_count}). Kraka did not delete or restore them. Please check.",
    "notice.workspace.rolled_back":
      "Rollback finished: {items} files, {conflicts} conflicts to resolve.",
    "notice.workspace.root_missing": "The root of workspace {workspace_name} is missing.",
    "notice.workspace.worktree_dir_left":
      "A worktree directory could not be removed and remains at {root}.",
    "notice.workspace.worktree_kept":
      "A separate working copy with changes (branch {branch}, {commits} commits, {uncommitted} uncommitted) was kept at {root}.",
    "notice.workspace.worktree_kept/child_deleted":
      "Sub-agent {name}'s conversation was deleted; its copy with changes (branch {branch}) is kept at {root}.",
    "notice.workspace.worktree_kept/child_discarded":
      "After the rollback, sub-agent {name}'s changes in its own copy (branch {branch}) were left as they were; the copy is kept at {root}.",
    "notice.workspace.worktree_kept/conv_gone":
      "The last conversation was deleted; the worktree with changes (branch {branch}) is kept at {root}.",
    "notice.workspace.worktree_kept/relocated":
      "The last conversation moved away; the worktree with changes (branch {branch}) is kept at {root}.",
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
    "say.addp.creates_at": "Creates {path}",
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
    "say.addp.signed_in": "as {login}",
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
    "say.agent.breadcrumb": 'Sub-agent {name} · delegated by "{parent_title}" · {executor}',
    "say.agent.card_ask_again": "Follow-up to {name}",
    "say.agent.card_at": "You asked {executor} to do this",
    "say.agent.card_delegate": "Delegated to {name} ({executor} {model})",
    "say.agent.changes_incomplete": "This list is incomplete: some changes were not recorded.",
    "say.agent.child_method_unavailable.handoff":
      "A sub-agent cannot switch executors; delegate a new one instead.",
    "say.agent.child_method_unavailable.policy": "Policy is set only in the main conversation.",
    "say.agent.child_method_unavailable.relocate":
      "A sub-agent cannot move on its own. One that shares the workspace moves with the main conversation; one with a separate working copy stays in its own worktree.",
    "say.agent.child_method_unavailable.remove":
      "A sub-agent's conversation is deleted with its main conversation, not on its own.",
    "say.agent.child_method_unavailable.rewind":
      "Rewind from the main conversation, together with the delegations after it.",
    "say.agent.delegate_account": "Account used: {account}",
    "say.agent.delegate_scope_default": "{executor} may be used in this conversation",
    "say.agent.delete_family": "Its {n} sub-agent conversations will be deleted too.",
    "say.agent.detached":
      "The main conversation was rewound to before it; it is detached and read-only.",
    "say.agent.direct_talk_note":
      "What you say here stays here; the main agent is only told that you talked to it and which files it changed afterwards.",
    "say.agent.handoff_with_background":
      "{n} background sub-agents are still running; switching executors will not stop them, and their replies will go to the new executor.",
    "say.agent.interrupted_restart": "Interrupted (Kraka restarted)",
    "say.agent.own_copy": "Works in its own copy",
    "say.agent.status_open": "In progress",
    "say.agent.status_queued": "Queued",
    "say.agent.status_running": "Running",
    "say.agent.status_waiting_agents": "Waiting for its own sub-agents",
    "say.agent.status_waiting_you": "Waiting for your approval ({n})",
    "say.agent.waiting_n": "Waiting for sub-agents ({n} running)",
    "say.agent.woke_parent": "This reply woke the main agent",
    "say.agents.active": "{n} active",
    "say.agents.asks": "{n} waiting for you",
    "say.agents.asks_you": "Asks you",
    "say.agents.brief": "Brief",
    "say.agents.brought": "From the sub-agent “{title}”:",
    "say.agents.ceiling": "Up to {mode}",
    "say.agents.ended": "{n} finished",
    "say.agents.from": "Delegated from “{title}”",
    "say.agents.from_unknown": "Delegated from another conversation",
    "say.agents.group.active": "In progress",
    "say.agents.group.ended": "Finished",
    "say.agents.group.waiting": "Waiting for you",
    "say.agents.isolated": "Own worktree",
    "say.agents.more_ended": "{n} that finished earlier",
    "say.agents.more_queued": "{n} more queued",
    "say.agents.more_replies": "{n} earlier replies",
    "say.agents.native": "Runs inside this conversation; view only",
    "say.agents.no_match": "No sub-agent matches",
    "say.agents.none": "No sub-agents yet",
    "say.agents.reply": "Sub-agent reply",
    "say.agents.reply_from": "Reply from the sub-agent “{title}”",
    "say.agents.result": "Result",
    "say.agents.steps": "{n, plural, one {# step} other {# steps}}",
    "say.agents.title": "Sub-agents",
    "say.agents.unfinished": "Did not finish",
    "say.agents.via": "Its sub-agent “{title}”",
    "say.agents.wants_run": "Wants to run",
    "say.agents.wants_secret": "Needs a secret from you",
    "say.appr.already_resolved": "Already {decision_text} on {by_device}",
    "say.appr.delivered": "Delivered",
    "say.appr.delivery_failed":
      "The decision was not delivered. The turn was not ended; you can stop it.",
    "say.appr.delivery_late": "Late delivery confirmation",
    "say.appr.delivery_moot": "It is no longer waiting for this answer",
    "say.appr.delivery_pending": "Recorded, being delivered",
    "say.appr.deny_at": "Denied automatically at {deadline, time} if no one answers",
    "say.appr.deny_ends_turn": "Denying ends this turn",
    "say.appr.evidence": "Evidence: {source_text}, {confidence_text}; blocked: {resource}",
    "say.appr.from_script": "Call {ordinal} of a script",
    "say.appr.held_connection":
      "This connection is on hold for you: approve to let it through without rerunning the command.",
    "say.appr.high_risk": "High risk",
    "say.appr.host_is_egress":
      "Allowing a host means trusting it not to become a destination for leaked data.",
    "say.appr.its_reason": "This is its explanation",
    "say.appr.late_deny_prompt": "Another device already approved this. Interrupt this turn?",
    "say.appr.long_term": "This is a long-term permission and will apply to future conversations.",
    "say.appr.need_full_device": "Needs a device with full permission to answer",
    "say.appr.no_evidence": "Kraka has not confirmed that the sandbox caused this failure.",
    "say.appr.note_unsupported": "This agent cannot receive a note.",
    "say.appr.observed_parse": "Kraka parsed this command; what actually runs is up to the agent.",
    "say.appr.one_call": "You are approving this one call, not the whole script.",
    "say.appr.project_relative":
      "Applies by relative path in every workspace of this project, and still applies after the conversation moves.",
    "say.appr.remember_differs":
      "What was actually remembered differs from the preview; this is what applies.",
    "say.appr.remember_what": "What will be remembered: {what}",
    "say.appr.rerun_after_allow":
      "This attempt was already blocked; after approval the command must run again.",
    "say.appr.rules_not_boundary":
      "Rules are not a boundary: commands written with redirects and similar forms are not matched.",
    "say.appr.subagent_asks":
      'Sub-agent "{name}" ({executor}) is asking, in conversation "{title}"',
    "say.appr.turn_covers_script":
      'Choosing "For this turn" also allows later requests of the same kind from this script.',
    "say.appr.unsandboxed": "Not limited by the sandbox, and not routed through the egress proxy.",
    "say.appr.via_grant": "Answered by an existing grant",
    "say.appr.via_policy": "Answered by policy",
    "say.appr.waits_forever": "Waits until someone answers",
    "say.ask.approval": "Needs approval",
    "say.ask.label": "Waiting on you",
    "say.ask.limit": "Usage limit reached",
    "say.ask.page": "{n} of {total}",
    "say.ask.plan": "Plan to confirm",
    "say.ask.question": "Question",
    "say.ask.resets": "Resets at {time}",
    "say.ask.review": "Done, to review",
    "say.ask.review_plain": "No files changed",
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
    "say.composer.preset.ask": "Ask",
    "say.composer.preset.full_access": "Full",
    "say.composer.preset.unattended": "Hands-off",
    "say.composer.preset.workspace_auto": "Auto",
    "say.composer.queue_held": "Held",
    "say.composer.rename_hint": "new title",
    "say.composer.search": "Search",
    "say.composer.stopping": "Stopping",
    "say.composer.too_long": "The message is too long; it can be at most 1 MiB.",
    "say.conn.connected": "Connected",
    "say.conn.connecting": "Connecting to Kraka…",
    "say.conn.draining": "Stopping or upgrading",
    "say.conn.frames_off": "Live output is off; content appears in chunks.",
    "say.conn.lagging": "This device is falling behind; what you see may not be current.",
    "say.conn.local": "This computer",
    "say.conn.offline": "Not connected",
    "say.conn.offline_action": "Not available while offline.",
    "say.conn.offline_send":
      "Not connected to Kraka, so this cannot be sent. Send it after reconnecting; your text is still in the box.",
    "say.conn.preparing": "Preparing…",
    "say.conn.reconnecting": "Disconnected. Reconnecting in {seconds}s.",
    "say.conn.reconnecting_now": "Reconnecting…",
    "say.conn.remote": "Remote",
    "say.conn.resyncing_stream": "Catching up on what was missed…",
    "say.conn.safe_mode": "Safe mode",
    "say.conn.start_failed": "The local environment could not start",
    "say.conn.stopping": "Shutting down",
    "say.conv.created_by_agent": "Created by the agent in the conversation {title}",
    "say.conv.created_by_deleted": "Created by the agent in a conversation that was deleted",
    "say.conv.delete_retained":
      "Its content is kept because {n} forks still reference it; for you it is deleted.",
    "say.conv.imported": "Imported read-only archive (from {source}, exported {exported, time})",
    "say.conv.relocation_boundary":
      "This turn is from before the conversation moved, so rewind, retry and edit cannot reach it. To start again from here, fork.",
    "say.conv.sharing": "Being shared",
    "say.conv.timers_end_on_restart":
      "When Kraka restarts, timers that have not come due end, and no turn is started for them.",
    "say.conv.timers_pending":
      "{n, plural, one {# timer} other {# timers}} waiting; the next is due at {next, time}",
    "say.conv.tool_mode": "Tool mode: {mode_text}",
    "say.conv.tool_mode_next": "From the next turn: {mode_text}",
    "say.conv.unbound":
      "The previous executor is unavailable, so this conversation has none. Choose an executor.",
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
    "say.cred.data_policy.anthropic":
      "Anthropic API: data is handled under Anthropic's commercial terms.",
    "say.cred.data_policy.google": "Google Gemini API: data is handled under Google's API terms.",
    "say.cred.data_policy.openai":
      "OpenAI: API keys and ChatGPT sign-in have different data policies; OpenAI's terms apply.",
    "say.cred.data_policy.unknown":
      "Kraka does not know who runs this endpoint or how it handles data.",
    "say.cred.host_only": "Only sent to this host: {host}",
    "say.cred.loopback.done": "Sign-in received. You can close this page and return to Kraka.",
    "say.cred.loopback.failed": "Sign-in was not completed. Return to Kraka and try again.",
    "say.cred.loopback.not_found": "Not found.",
    "say.cred.paste_redirect":
      "After sign-in the browser will land on an address that does not load. Paste that entire address here.",
    "say.cred.purge_note":
      "Subscription sign-ins are not disconnected automatically; disconnect them on the provider's account page.",
    "say.cred.remove_local_only":
      "This removes it only from this machine. To invalidate the key, revoke it at the provider.",
    "say.cred.remove_revoke":
      "Kraka will ask the provider to disconnect and tell you if it cannot confirm.",
    "say.cred.storage_file":
      "Stored in a file only your system user can read; other programs running as you can read it.",
    "say.cred.storage_keychain": "Stored in the system keychain.",
    "say.ctx.agent_compacted": "It has compacted its context {n} times.",
    "say.ctx.auto_off": "Automatic compaction is off.",
    "say.ctx.not_yet": "No request has been sent to the model yet.",
    "say.ctx.observed":
      "It reports {used_tokens, tokens} tokens of context in use{window_text} (reported by it, not estimated by Kraka).",
    "say.ctx.unknown_external": "Kraka does not know what is in its context.",
    "say.ctx.usage":
      "Next request about {est, tokens} tokens, {pct}% of the window; about {left, tokens} until auto-compaction (estimate).",
    "say.ctxw.about": "context about {n}%",
    "say.ctxw.auto": "Compacts on its own at {at}",
    "say.ctxw.compact_does": "summarise earlier turns",
    "say.ctxw.tip": "{used} of {window} tokens",
    "say.ctxw.tip_about": "{used} of about {window} tokens",
    "say.ctxw.word": "context {n}%",
    "say.daemon.draining": "Kraka is preparing to stop or upgrade and will not start new turns.",
    "say.daemon.prev_crash":
      "Kraka ended abnormally last time: running turns were marked interrupted, and Kraka did not continue anything automatically.",
    "say.daemon.safe_mode":
      "Kraka is in safe mode: you can only view and export diagnostics. What you see is the last recorded state, not the current one.",
    "say.daemon.store_full":
      "The disk is full; work interrupted last time is not yet settled. It will be once space is freed.",
    "say.desk.ask":
      "{n, plural, one {# conversation is still running} other {# conversations are still running}}",
    "say.desk.ask_detail":
      "They can keep running in the background after {name} quits, or stop now. {name} remembers your choice.",
    "say.desk.closing_does_not_stop":
      "Closing the window or quitting the desktop app does not stop work in progress: the service finishes it, and you can see it next time or from another device.",
    "say.desk.confirm_restart_busy":
      "Restarting interrupts {turns, plural, one {# running turn} other {# running turns}} and reopens {terminals, plural, one {# terminal} other {# terminals}}. Restart anyway?",
    "say.desk.confirm_synced_home":
      "This location is synced elsewhere and the data directory is not encrypted: conversations and credential files would be synced too. Use this location anyway?",
    "say.desk.home_backed_up":
      "Kraka's data directory is in a location Time Machine backs up, so backups will include conversations and key files. To exclude it, run this in Terminal: {command}",
    "say.desk.no_sandbox":
      "No sandbox is available on this machine: every kernel command will ask you first.",
    "say.desk.notify_only_while_running":
      "Notifications arrive only while the desktop app is running: it does not start at login (the service does).",
    "say.desk.notify_shell.env_changed":
      "The Kraka at this location is now a different environment and the connection is paused; open Kraka to handle it.",
    "say.desk.notify_shell.identity_changed":
      "This environment's Kraka identity changed and the connection is paused; open Kraka to handle it.",
    "say.desk.notify_shell.install_blocked":
      "The system blocked the service registration; open Kraka to see what to do.",
    "say.desk.notify_shell.tls_mismatch":
      "The remote address's certificate differs from the one recorded and the connection is paused; open Kraka to handle it.",
    "say.desk.notify_shell.unresponsive":
      "The Kraka service is not responding; open Kraka to decide whether to end it.",
    "say.desk.notify_shell.update_ready": "A desktop app update is ready.",
    "say.desk.peer_rejected":
      "Programs started from a Kraka terminal cannot connect to Kraka; open it from the system launcher.",
    "say.desk.pending_reload":
      "The service registration was updated and takes effect at your next login (or when the service restarts).",
    "say.desk.preview_title": "Preview · {host_port}",
    "say.desk.running": "{n, plural, one {# conversation running} other {# conversations running}}",
    "say.desk.sleep_explain":
      "If the machine sleeps for more than 5 minutes, running kernel turns are marked interrupted and you choose whether to continue after waking; external agents handle their own turns.",
    "say.desk.tray_first_close":
      "Kraka desktop is still running in the notification area; the service is separate, and quitting the desktop app does not stop work in progress.",
    "say.desk.update_needs_daemon":
      "The new desktop app may need the service to be updated first, so it was not installed automatically; you can still install it manually.",
    "say.desk.waiting": "{n} waiting for you",
    "say.desk.warn_other": "Installation note ({code}): {message}",
    "say.desk.windows_pairing":
      "This computer's desktop app can't register itself yet. Connect from a browser instead: run `kraka start --print-pairing`.",
    "say.desk.wrong_arch":
      "This is the Intel build running under translation on Apple silicon; it is slower, and the service will keep using Intel builds. Download the Apple silicon build instead.",
    "say.dev.capped":
      "This device is capped at Restricted. Full permission must be confirmed on the computer running Kraka.",
    "say.dev.capped_reason":
      "Restricted when connected through {entrypoint_name}: encryption on this entry point ends at a third party.",
    "say.dev.check_code": "Check that the other screen shows the same code.",
    "say.dev.confirmed_by": "Confirmed by {device_name}",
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
    "say.dev.full_is_shell": "Full permission is equivalent to a shell on this computer.",
    "say.dev.full_third_party":
      "Whoever ends the encryption could then impersonate this device with full permission.",
    "say.dev.idle_after": "After {n, plural, one {# minute} other {# minutes}}",
    "say.dev.idle_exit": "Stop when idle",
    "say.dev.idle_exit_body":
      "Kraka runs in the background and stops after this long with no window open, nothing running and Tailscale off.",
    "say.dev.idle_never": "Never",
    "say.dev.invite_row": "Invitation, {expiry}",
    "say.dev.invites": "Invitations",
    "say.dev.key_not_hardware": "Not hardware-bound",
    "say.dev.label": "{app} on {system}",
    "say.dev.list": "Devices",
    "say.dev.loopback_only": "This address works only on this computer",
    "say.dev.network_only": "The device must be on the same network",
    "say.dev.never_seen": "not seen yet",
    "say.dev.new_local_device":
      "A new local device registered: {name} ({kind}, {platform}) at {registered, time}. Not yours? Revoke it.",
    "say.dev.no_address": "No address another device can reach yet",
    "say.dev.none": "No other devices yet",
    "say.dev.online": "online",
    "say.dev.owner": "owner",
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
    "say.dev.revoke_done_1":
      "Content already read cannot be recalled, and actions already approved and run are not undone.",
    "say.dev.revoke_done_2":
      "There is no out-of-band revocation: without another full-permission device, you must go back to the computer running Kraka.",
    "say.dev.revoke_title": "Revoke {name}?",
    "say.dev.scan": "Scan with the other device, or open the address",
    "say.dev.seen": "seen {when}",
    "say.dev.self_reported": "Reported by the device",
    "say.dev.tailnet_only": "The device must be on the same tailnet",
    "say.dev.this_device": "this device",
    "say.dev.unknown_device": "another device",
    "say.dev.unnamed": "A new device",
    "say.dev.wants": "{name} wants to connect",
    "say.diag.log_level":
      "The diagnostic log level is not the default: logs are more detailed and bundles larger.",
    "say.diag.omitted_scrub":
      "Some files were left out of the diagnostics bundle because they could not be filtered.",
    "say.diag.sink_degraded": "Diagnostic logs are not being fully written right now.",
    "say.diff.agent_unaware": "It does not know the file was changed back unless you tell it.",
    "say.diff.ambient": "Also changed by you or another tool",
    "say.diff.base_baseline": "Compared with the workspace baseline",
    "say.diff.base_commit": "Compared with commit {head}",
    "say.diff.base_partial":
      "Compared with the review baseline (commit {head}, only committed paths updated)",
    "say.diff.binary": "Binary file",
    "say.diff.changed_after_commit": "Changed again after the commit",
    "say.diff.changes_elsewhere": "This conversation also has changes in {workspace}",
    "say.diff.compared": "Changes were found by comparison",
    "say.diff.incomplete":
      "A step in this turn was not recorded, so its changes may be missing here; this turn cannot be rolled back.",
    "say.diff.interrupted_scan":
      "This turn was interrupted. Changes found afterwards are listed too, and some may not be its own.",
    "say.diff.mixed_owner":
      "A rollback cannot tell who changed it, so you will be asked item by item.",
    "say.diff.mixed_owner_file":
      "Other agents or you were also editing during this time; it is unclear who changed it.",
    "say.diff.not_ended": "This turn is still running.",
    "say.diff.not_text": "This file is not text, so no diff can be shown.",
    "say.diff.protected_path": "Protected path",
    "say.diff.scope_changed":
      "The checkpoint scope changed between these points; some additions and removals only reflect that.",
    "say.diff.truncated": "Too many changed paths; only the latest 2,000 are listed.",
    "say.diff.unattributed": "Not attributed to a specific call",
    "say.ev.agent_note":
      "You talked directly with sub-agent {name} ({turns} times); it changed {files_total} files afterwards.",
    "say.ev.assurance_changed": "The assurance level changed from {from_text} to {to_text}.",
    "say.ev.attempt_error_final": "The model request failed and was given up: {class_text}.",
    "say.ev.attempt_error_retry":
      "The model request failed ({class_text}); retrying in {after_ms, duration}.",
    "say.ev.binding_closed_unavailable":
      "{executor} is unavailable and no longer handles this conversation.",
    "say.ev.binding_opened": "Now handled by {executor} ({assurance_text}).",
    "say.ev.binding_resumed": "Reconnected to its previous session.",
    "say.ev.fork_origin": 'Forked from "{title}"; the history above is inherited.',
    "say.ev.fork_origin_gone":
      "Forked from a deleted conversation; the history above is inherited.",
    "say.ev.forked": "A new conversation was forked from here.",
    "say.ev.job_ended": "Background job ended: {reason_text}.",
    "say.ev.policy_set": "This conversation's policy changed to {preset_text}.",
    "say.ev.profile_switched":
      "The model changed from {from} to {to}; what could not carry over is listed below.",
    "say.ev.relocated": "The conversation moved from {from} to {to}.",
    "say.ev.relocated_carried": "{carried} paths were taken along; {left} stayed where they were.",
    "say.ev.step_failed": "This step could not start.",
    "say.ev.unknown": "Something happened ({event}).",
    "say.ev.unknown_entry": "There is a record this version does not recognize ({entry_kind}).",
    "say.exe.acp.account":
      "Runs {name}, which you installed, configured and signed in to yourself; it sends model requests its own way.",
    "say.exe.acp.death_unknown": "What it was doing when it stopped has an unknown result.",
    "say.exe.acp.delegate_unverified": "Can delegate: not verified.",
    "say.exe.acp.limited":
      "Generic ACP agent: native rewind, interjection, recovery and more are limited; unavailable actions are greyed out.",
    "say.exe.acp.login_hint": "Sign in following this agent's own instructions.",
    "say.exe.acp.mcp_unverified": "Handed to {name}; Kraka cannot see whether it loaded them.",
    "say.exe.acp.native_adapter":
      "Kraka has a native integration for {product} with fuller capabilities.",
    "say.exe.acp.native_mode": "This is {name}'s own mode; it decides which actions ask you.",
    "say.exe.acp.no_interject":
      "This agent does not support interjections; your message will be sent after this turn ends.",
    "say.exe.acp.no_once_option":
      'It offered no "just this once" option; Kraka will not choose "always allow" for you, so this was sent as a rejection.',
    "say.exe.acp.package_runner":
      "This command may download packages on every start, and its version may change silently.",
    "say.exe.acp.rewind_restart":
      "{name} cannot rewind its own conversation; after a rollback it starts a new session with only the handoff summary.",
    "say.exe.acp.untrusted":
      "Confirm trust before using it: Kraka cannot stop it from reading the repository's configuration.",
    "say.exe.acp.usage_not_reported": "Usage: {name} does not report token counts.",
    "say.exe.acp.version_self_reported": "Version as reported by the agent.",
    "say.exe.claude_code.account":
      "Usage counts toward your own Claude account; Anthropic's rules apply.",
    "say.exe.claude_code.death_unknown":
      "What it was doing when it stopped has an unknown result: it may have finished, partly finished, or not started.",
    "say.exe.claude_code.login_hint": "Sign in by running claude auth login in a terminal.",
    "say.exe.claude_code.reuses_rules": "It reuses the rules you already have in Claude Code.",
    "say.exe.claude_code.sandbox_after_start":
      "This agent's sandbox can only be confirmed after it starts.",
    "say.exe.claude_code.ungated":
      "Not going through Kraka: its hooks, plugins, user-level MCP servers and claude.ai connectors.",
    "say.exe.claude_code.usage_partial":
      "Reported by Claude Code; may exclude its own sub-agents and helper calls.",
    "say.exe.codex.background_terminals":
      "This agent may leave background processes of its own; stopping the turn does not end them. They end when the conversation closes or is idled out.",
    "say.exe.codex.death_unknown":
      'What it was doing when it stopped has an unknown result: its "aborted" mark does not distinguish not started from half done.',
    "say.exe.codex.login_hint": "Sign in by running codex login in a terminal.",
    "say.exe.codex.ungated":
      "Not going through Kraka: its rules files and trusted-command list, and hooks and plugins in your home directory.",
    "say.exe.installed_by_you": "Runs your own installed and signed-in {executor}",
    "say.exe.job_uncontrolled": "This job is no longer controlled by Kraka",
    "say.exe.kernel.summary":
      "Every call is decided by Kraka, commands run in Kraka's sandbox, usage is exact, and the context can be rebuilt.",
    "say.exe.may_continue_itself": "It may continue on its own",
    "say.exe.mcp_unavailable": "MCP unavailable",
    "say.exe.opencode.codemode":
      "Run by OpenCode's script runtime; calls inside it are not shown one by one.",
    "say.exe.opencode.death_unknown":
      "What it was doing when it stopped has an unknown result; it does not know either.",
    "say.exe.opencode.deny_batch": "Other pending requests will be cancelled too",
    "say.exe.opencode.login_hint":
      "Sign in within OpenCode for its session store, or provide an API key in the environment.",
    "say.exe.opencode.loopback_password":
      "OpenCode's local port is protected from other programs on this machine only by a one-time password.",
    "say.exe.opencode.private_store":
      "OpenCode in Kraka uses a separate session store: it needs an API key in the environment, or a separate sign-in.",
    "say.exe.opencode.repo_config_tools":
      "The repository's OpenCode config can change which tool services it connects to.",
    "say.exe.opencode.ungated":
      "Not going through Kraka: formatters it runs after writing files, language servers it starts, and globally configured MCP servers and plugins.",
    "say.exe.opencode.usage_partial":
      "Reported by OpenCode; may exclude helper calls. Charges follow the provider's bill.",
    "say.exe.path_version": "{path}, version {version}",
    "say.exe.pi.account":
      "Runs your own installed and signed-in Pi; model requests are sent by Pi using your Pi sign-in.",
    "say.exe.pi.death_unknown":
      "Pi may not have saved results from the interrupted turn; after reconnecting, the model sees calls with no result.",
    "say.exe.pi.extension_tool":
      "This tool comes from a Pi extension; Kraka cannot see what it does after approval.",
    "say.exe.pi.login_hint": "Sign in by typing /login in Pi.",
    "say.exe.pi.mcp_home_args":
      "On Pi, arguments starting with ~/ are read relative to your home directory.",
    "say.exe.pi.repo_trust":
      "Whether the repository's Pi config applies is decided by Pi's own project trust.",
    "say.exe.pi.ungated":
      "Not going through Kraka: extensions you installed (same process; processes they start skip the gate), extra Pi processes started by the sub-agent example extension, and direct command entry points.",
    "say.exe.pi.unverified":
      "This Pi version is not verified by Kraka: it will not ask you, can only be used in conversations set to full access, and will not open in untrusted workspaces.",
    "say.exe.unverified_version":
      "This version has not been verified by Kraka; the related capabilities are off for now.",
    "say.exe.woke.other": "It continued on its own (cause: {wake})",
    "say.exe.woke.restart": "It continued on its own after restarting",
    "say.exe.woke.shell": "Its background command finished, so it continued on its own",
    "say.exe.woke.subagent": "Its background sub-agent finished, so it continued on its own",
    "say.exe.woke.unknown": "It started on its own; Kraka does not know why",
    "say.exec.account": "Account",
    "say.exec.added": "Added by hand",
    "say.exec.checked": "Checked {when}",
    "say.exec.checking": "Checking",
    "say.exec.copied": "Copied",
    "say.exec.forget_body":
      "It leaves the model menu. Threads that used it keep their history but cannot continue with it.",
    "say.exec.forget_title": "Forget {name}?",
    "say.exec.found": "Found automatically",
    "say.exec.models": "{n, plural, one {# model} other {# models}}",
    "say.exec.none": "No executors found on this computer",
    "say.exec.none_ready": "No executor is ready yet",
    "say.exec.program": "Program",
    "say.exec.signin.cancelled": "Sign-in cancelled",
    "say.exec.signin.code": "Open this address and enter the code",
    "say.exec.signin.done": "Signed in",
    "say.exec.signin.expired": "The sign-in expired",
    "say.exec.signin.failed": "Sign-in did not finish",
    "say.exec.signin.open": "Open this address and sign in",
    "say.exec.signin.starting": "Starting sign-in",
    "say.exec.signin.verifying": "Confirming the sign-in",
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
    "say.exec.version": "Version",
    "say.export.masked_best_effort":
      "Masked {n} possible secrets. Secrets the rules do not recognize remain; not everything masked is a secret.",
    "say.export.v2_old_reader":
      "This file includes sub-agent conversations; older versions of Kraka cannot read it.",
    "say.export.with_children": "Exported together with {n} sub-agent conversations.",
    "say.file.denied": "On the deny-read list",
    "say.file.ignored": "Ignored by ignore rules",
    "say.file.lossy": "Name is not valid UTF-8; visible but cannot be opened",
    "say.file.no_redaction":
      "Files not on the deny-read list can be read in full by any device; add a file to the deny-read list to block it.",
    "say.file.not_previewable": "This file cannot be previewed",
    "say.file.open_remote_disabled":
      "This file is on the computer running Kraka, and this device cannot open an editor there. Preview it read-only in Kraka, or copy the path.",
    "say.fork.files_now":
      "After forking, the files are as they are now in the chosen workspace, not as at the fork point.",
    "say.fork.no_policy_grants": "A fork does not carry this conversation's policy and grants.",
    "say.frame.attention": "A conversation is waiting for you",
    "say.frame.navigation": "Navigation",
    "say.git.check_repo": "Please check the repository's state.",
    "say.git.env_ignored":
      "GIT_* variables from your login environment do not apply to Kraka's git operations.",
    "say.git.no_hooks":
      "Commits, merges and pushes through Kraka do not run hooks: pre-commit checks will not run.",
    "say.git.no_signing": "Commits made through Kraka are not signed.",
    "say.git.setup_failed": "The setup command failed ({detail}).",
    "say.git.setup_interrupted":
      "The setup command was still running when Kraka restarted and was not rerun.",
    "say.git.setup_running": "The setup command is running; your first input will wait for it.",
    "say.git.setup_skipped.delegated":
      "Worktrees created by delegation do not run the setup command.",
    "say.git.setup_skipped.rebuilt":
      "The setup command was not rerun when the worktree was recreated.",
    "say.git.setup_skipped.tier":
      "Started from a restricted device, so the setup command did not run.",
    "say.git.unavailable": "No usable git on this machine, so this is unavailable.",
    "say.git.worktree_from_commit":
      "Branched from a commit: uncommitted changes are not carried over, and submodule directories are empty.",
    "say.grant.conv_removed":
      "The conversation that issued it was deleted; the grant is still in effect.",
    "say.grant.expires_unused": "Expires after {days} days without use",
    "say.grant.expires_unused_at": "Expires after about {at, time}",
    "say.grant.last_used_approx": "Last used (approx.): {at, time}",
    "say.grant.min_assurance": "This grant does not apply to executors with weaker assurance.",
    "say.grant.suspended": "Not in effect for the current executor",
    "say.handoff.agent_sandbox":
      "{name} runs commands in its own sandbox. Kraka cannot verify which restrictions it enforces.",
    "say.handoff.assurance_lower": "The new executor's assurance is weaker than now.",
    "say.handoff.card": "Handoff from {from} to {to} ({tier_text}, {mode_text})",
    "say.handoff.children_continue":
      "{n, plural, one {One sub-agent is still working. Its reply will go to the new executor.} other {# sub-agents are still working. Their replies will go to the new executor.}}",
    "say.handoff.delivery_pending":
      "The previous switch is waiting for your next message. You can undo it before switching again.",
    "say.handoff.estimate": "Estimated {low}–{high} tokens",
    "say.handoff.fewer_protections":
      "The new executor offers fewer protections when running commands.",
    "say.handoff.goes_with_next_input": "The handoff will be delivered with your next input to it.",
    "say.handoff.inject_failed": "Writing the history into its native session failed.",
    "say.handoff.interrupt_first": "A turn is still running. Stop it first, then hand off?",
    "say.handoff.maybe_twice": "The handoff may have been delivered twice.",
    "say.handoff.note": "A note for {name} (optional)",
    "say.handoff.notes_budget":
      "The note may use at most a third of this tier (about {max, tokens} tokens); now about {now, tokens}.",
    "say.handoff.package": "View the summary",
    "say.handoff.preparing_summary": "Preparing the summary…",
    "say.handoff.proceed.task_unavailable":
      "Hand off anyway: it will first ask you what to do. You can also write a note describing the task.",
    "say.handoff.proceed.window_too_small":
      "Hand off anyway: the handoff will take a large part of its context window. You can also pick a smaller tier, a model with a larger window, or a shorter note.",
    "say.handoff.quotes_masked":
      "Possible secrets are masked in quotes that are not your own words; your own words are handed over as written.",
    "say.handoff.remaining_jobs":
      "There may still be {n, plural, one {one job} other {# jobs}} running in the background. {name} cannot take them over.",
    "say.handoff.reply_in_progress":
      "A reply is in progress. You can wait for it to finish, or stop it now and then switch.",
    "say.handoff.repo_hooks_now":
      "This repository currently configures these hooks, which will not run with the new executor: {hooks}",
    "say.handoff.size": "Summary length",
    "say.handoff.switch_hint":
      "Your messages and files stay here. When you send your next message, {name} will also receive a summary of this conversation.",
    "say.handoff.switch_pending":
      "Your next message will go to {name} with the conversation summary.",
    "say.handoff.switch_title": "Switch to {name}?",
    "say.handoff.tier_auto": "{tier_text} chosen automatically",
    "say.handoff.updated_summary":
      "The conversation changed. Review the updated summary before switching.",
    "say.home.conversation": "This build does not show a conversation's content yet.",
    "say.home.navigation_hint": "Conversations that need you show up here.",
    "say.home.nothing": "No conversations",
    "say.home.title": "Conversations",
    "say.hook.not_boundary":
      "Hooks check command text and are not a boundary; on failure they allow by default. Set on_failure: block to stop instead.",
    "say.import.child_missing": "The sub-conversation was not included in the file.",
    "say.import.foreign_id": "ID from the source environment",
    "say.input.attachment_too_large": "Each attachment can be at most 5 MiB.",
    "say.input.gave_up":
      "Delivery could never be confirmed. Check the current state and send again if needed.",
    "say.input.interject_unsupported":
      "This agent does not support interjections; this will be queued for the next turn.",
    "say.input.invokes_skill": "This will invoke the skill {name}",
    "say.input.outbox_confirm": "The conversation has moved on. Send anyway?",
    "say.input.outbox_pending": "Not yet delivered",
    "say.input.outbox_volatile":
      "Unsent inputs are stored on this device; clearing browser or app data loses them.",
    "say.input.sending": "Sending",
    "say.input.unconfirmed": "Delivery not yet confirmed",
    "say.interject.converted": "Not delivered in time; turned into a queued input",
    "say.interject.seen_late": "Later confirmed as seen",
    "say.interject.unconfirmed_seen": "Delivered, but not confirmed as seen",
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
    "say.list.card.approvals":
      "{n, plural, one {# approval is} other {# approvals are}} waiting for you",
    "say.list.card.created": "Created",
    "say.list.card.directory": "Directory",
    "say.list.card.executor": "Executor",
    "say.list.card.policy": "Policy",
    "say.list.card.questions":
      "{n, plural, one {# question is} other {# questions are}} waiting for you",
    "say.list.card.unread": "Has output you have not seen yet",
    "say.list.card.worktree": "A worktree of its own",
    "say.list.count": "{n, plural, one {# conversation} other {# conversations}}",
    "say.list.decide": "Needs you",
    "say.list.failed": "That did not work: {reason}",
    "say.list.loading": "Loading…",
    "say.list.mark.agents":
      "{n, plural, one {# sub-agent ask is} other {# sub-agent asks are}} open",
    "say.list.mark.archived": "Archived",
    "say.list.mark.damaged": "Its log is damaged and takes no more entries",
    "say.list.mark.frozen": "Its log is read-only",
    "say.list.mark.imported": "Imported read-only archive",
    "say.list.mark.jobs": "{n, plural, one {# background job} other {# background jobs}} running",
    "say.list.mark.missing": "Its directory is missing",
    "say.list.mark.queued": "{n, plural, one {# input} other {# inputs}} queued",
    "say.list.mark.timers": "{n, plural, one {# timer} other {# timers}} waiting",
    "say.list.no_match": "No matching conversations",
    "say.list.phrase_pair": "{first}, {next}",
    "say.list.pinned": "Pinned",
    "say.list.project_in_use": "It still has conversations",
    "say.list.remove.body": "Once deleted it leaves the list and cannot be restored.",
    "say.list.remove.running": "Its running turn is interrupted first.",
    "say.list.remove.title": "Delete this conversation?",
    "say.list.rename_project": "Project name",
    "say.list.rename_title": "Conversation title",
    "say.list.running": "Running",
    "say.list.search_label": "Search conversations",
    "say.list.signal.asks": "A conversation is waiting for you",
    "say.list.signal.busy": "A conversation is running",
    "say.list.signal.error": "A conversation has a problem",
    "say.list.state.approval": "Approval",
    "say.list.state.blocked": "Blocked",
    "say.list.state.done": "Done",
    "say.list.state.failed": "Failed",
    "say.list.state.held": "On hold",
    "say.list.state.interrupted": "Interrupted",
    "say.list.state.question": "Question",
    "say.list.state.running": "Running",
    "say.list.state.stopping": "Stopping",
    "say.list.state.unbound": "No executor",
    "say.list.state.waiting_agents": "Sub-agents",
    "say.list.untitled": "Untitled conversation",
    "say.look.base_theme.kraka":
      "A deep ink black and a frost white, lit with a touch of moonlight",
    "say.look.base_theme.neutral": "Neutral graphite with quiet contrast",
    "say.look.base_theme.paper": "Warm surfaces and a serif for reading",
    "say.look.base_theme.slate": "Cool blue-grey with crisp edges",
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
    "say.look.theme.kinds.base": "Built in",
    "say.look.theme.kinds.saved": "Imported",
    "say.look.theme.kinds.tweakcn": "tweakcn preset",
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
    "say.look.transparency.advanced_hint.mac":
      "The system material, and how the window looks when inactive.",
    "say.look.transparency.advanced_hint.other": "The system material.",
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
    "say.look.transparency.description":
      "What is behind the interface, and how much shows through each surface.",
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
    "say.look.typography.advanced_hint":
      "Fine-tune the size, line height and weight of each text role.",
    "say.look.typography.code": 'const config = await load("settings.json")',
    "say.look.typography.code_font": "Code font",
    "say.look.typography.code_font_hint": "Code, terminals and technical values.",
    "say.look.typography.content_font": "Content font",
    "say.look.typography.content_font_hint": "Messages and longer reading.",
    "say.look.typography.densities.comfortable": "Comfortable",
    "say.look.typography.densities.compact": "Compact",
    "say.look.typography.density": "Density",
    "say.look.typography.density_hint": "The spacing of controls and navigation.",
    "say.look.typography.description": "Fonts, text size and density.",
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
    "say.look.typography.roles.subheading": "Subheading",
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
    "say.look.wallpaper.advanced_hint": "Tune composition and tint.",
    "say.look.wallpaper.assignment": "Wallpaper for",
    "say.look.wallpaper.blur": "Image blur",
    "say.look.wallpaper.blur_hint": "Soften detail behind the interface.",
    "say.look.wallpaper.clear_hint":
      "All {amount} images will be removed. Your other appearance settings stay as they are.",
    "say.look.wallpaper.clear_title": "Clear the wallpaper library?",
    "say.look.wallpaper.description": "Blend your own images with the theme and window surfaces.",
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
    "say.mcp.issuer_host": "Authorization server: {issuer_host}",
    "say.mcp.not_sandboxed":
      "It runs with your permissions, outside the sandbox; Kraka sees the calls and results, not what it actually does.",
    "say.mcp.ready_last": "Last connection succeeded",
    "say.mcp.redirect_uri":
      "The redirect address is http://127.0.0.1:{port}/auth/callback; if the server needs a fixed port, set mcp.oauth_callback_port.",
    "say.mcp.tools_changed_grants":
      "These changed tools still use permissions you granted earlier: {grants}",
    "say.memory.untrusted":
      "Memories are written by the model, possibly after reading untrusted content; they are not rules.",
    "say.model.chat_only": "No tool calling: chat only",
    "say.model.context_too_large": "It does not fit the new model's window. Compact first.",
    "say.model.differs_from_preview":
      "The result differs from the preview; this list of losses is what applies.",
    "say.model.effort_dropped":
      "The new model lacks your chosen reasoning effort; the default will be used.",
    "say.model.listed_value": "Endpoint reports: {value}",
    "say.model.plan_blocked": "Some history cannot be carried to the new model.",
    "say.model.unverified": "These facts have no reliable source: {fields}",
    "say.model.user_facts": "Some facts declared by you",
    "say.new.no_project": "No project: work in a new temporary directory",
    "say.new.nothing_available":
      "No executor is available yet: add a model credential, or install and sign in to an external agent.",
    "say.new.preselect_first_use": "Based on your credentials and installed agents",
    "say.new.preselect_last": "Based on your last choice",
    "say.new.restricted_executor":
      "A restricted device cannot start a conversation with this executor: it has no enforced sandbox.",
    "say.new.version_known_issues": "This version has known issues; some features are turned off.",
    "say.new.version_untested":
      "This version has not been verified by Kraka; related features are turned off.",
    "say.notice.adapter.api_key_inject":
      "This API key will be placed in the agent process's environment, readable by it and everything it starts; subscription tokens are never passed. Turning this off takes effect at its next start.",
    "say.notice.mcp.proxy":
      "Connections to HTTP MCP servers and their authorization servers will go through this proxy; it sees target hosts and traffic size and timing, not encrypted content. Local servers bypass it.",
    "say.notice.net.upstream_proxy":
      'Sandboxed commands and web fetches will go through this proxy; it sees target hosts, traffic size and timing, and plain http content. Names are not resolved locally, so the "block private addresses" check no longer works.',
    "say.notice.policy.default_preset":
      "This changes the default for every project and conversation without its own policy; full access means no sandbox and no questions.",
    "say.notice.provider.base_url":
      "Conversation content will be sent to this address; credentials go only to the host they were registered for, and mismatched requests are not sent.",
    "say.notice.provider.extra_headers":
      "These headers are plain text and stay in the record permanently; do not put keys here.",
    "say.notice.provider.insecure_http":
      "Conversation content and credentials will be sent unencrypted to this address and can be read along the way. Only enable for inference servers on networks you control; local addresses do not need it.",
    "say.notice.provider.proxy":
      "Connections to this provider will go through this proxy; it sees target hosts and traffic size and timing, not encrypted content; with a plain http endpoint it sees everything.",
    "say.notice.push.endpoint_hosts":
      "Kraka will send requests to addresses under these host suffixes given by subscribing devices; adding a suffix that is not a push service lets those devices direct Kraka to connect to it.",
    "say.notice.quota.agent_credential":
      "Kraka will read this agent's sign-in credential, read-only, only to check quota. This is not permitted by the provider's terms and may get the account restricted. Kraka does not store or refresh it or use it for anything else.",
    "say.notice.remote.enable":
      "Kraka will start listening on network ports. Connecting devices still have to prove who they are each time; devices coming through a third-party entry point are capped at Restricted.",
    "say.notice.sandbox.widen":
      "This widens the sandbox: listed directories can be written, paths read, environment variables passed to commands, and hosts contacted without asking. Allowing a host means trusting it not to become a destination for leaked data.",
    "say.notice.update.proxy":
      "Connections that check for and download updates (including data packs) will go through this proxy; it sees target hosts and traffic size and timing, but not encrypted content. Updates are trusted only by their signatures, which the proxy cannot change.",
    "say.notify.blocked":
      "The system is not letting Kraka show banners. Allow it in the system’s notification settings.",
    "say.notify.choice": "Conversation alerts",
    "say.notify.denied":
      "Notifications are blocked for this page. Allow them in the browser’s site settings, or choose sound only.",
    "say.notify.description": "When a conversation needs you while you are looking elsewhere.",
    "say.notify.hint": "When a conversation asks for you, finishes or fails.",
    "say.notify.mode.banner": "Banner",
    "say.notify.mode.both": "Banner and sound",
    "say.notify.mode.off": "Off",
    "say.notify.mode.sound": "Sound only",
    "say.notify.prev_crash":
      "Kraka ended abnormally last time; interrupted work is waiting for you",
    "say.notify.test_body": "Alerts look like this.",
    "say.notify.title": "Notifications",
    "say.notify.turn_end.completed": '"{title}": the turn finished',
    "say.notify.turn_end.failed": '"{title}": the turn failed',
    "say.notify.turn_end.interrupted": '"{title}": the turn was interrupted',
    "say.notify.unsupported": "Notifications are not available here. Sound only still works.",
    "say.notify.waiting": '"{title}" is waiting for your answer',
    "say.obs.approvals.after_own_rules":
      "{executor} decides by its own rules first and asks Kraka only when unsure.",
    "say.obs.approvals.emulated":
      "Kraka intercepts its tools through an injected extension; actions outside its tools are invisible to Kraka.",
    "say.obs.approvals.none": "It never asks.",
    "say.obs.approvals.policy_engine": "Kraka decides every call.",
    "say.obs.approvals.sandbox_escapes":
      "{executor} acts freely inside its sandbox and asks Kraka only to go beyond it.",
    "say.obs.assurance.gate": "Unrestricted once approved",
    "say.obs.assurance.none": "It will not ask",
    "say.obs.assurance.os_executor":
      "Limited by the agent's own sandbox, which Kraka cannot verify",
    "say.obs.assurance.os_kraka": "Limited to the workspace by the operating system",
    "say.obs.degraded": "Automatically tightened: {items}",
    "say.obs.managed_worktree": "Worktree created by Kraka",
    "say.obs.observed": "Observed",
    "say.obs.observed_explain":
      "This is what Kraka saw the agent report; it may be incomplete, and Kraka cannot verify it.",
    "say.obs.policy_adjusted": "(adjusted)",
    "say.obs.policy_unavailable":
      "This conversation's policy cannot be enforced on this executor, so turns will not start. Choose an available policy for it, or switch executors.",
    "say.obs.shared_dir": "Other conversations are also working in this directory",
    "say.obs.unenforced.fs_scope":
      "File scope can only be checked when this agent asks; it cannot cover what it does not ask about.",
    "say.obs.unenforced.net_mode":
      "Network scope can only be checked when this agent asks; it cannot cover what it does not ask about.",
    "say.obs.ungated_unknown": "Kraka does not know which of this agent's actions skip asking.",
    "say.obs.unknown": "Unknown",
    "say.pair.claim_refused":
      "Pairing did not succeed. Generate a new pairing code on a paired device.",
    "say.pair.code_mismatch":
      "The numbers do not match the new device, so the pairing was cancelled. Start again.",
    "say.pair.ended.confirmed": "Paired",
    "say.pair.ended.exhausted": "Too many attempts",
    "say.pair.ended.expired": "Expired",
    "say.pair.ended.rejected": "Rejected",
    "say.pair.no_camera": "This device has no camera; paste the link or enter the pairing code.",
    "say.pair.peer_unverified": "Not verified",
    "say.pair.sas_show": "Enter these 6 digits on a paired device: {code}",
    "say.pair.state_waiting_claim": "Waiting for the new device to scan or enter the code",
    "say.pair.state_waiting_you": "Waiting for your confirmation",
    "say.pair.web.code": "Confirm the code {code} on your host.",
    "say.pair.web.environment": "Environment",
    "say.pair.web.identify": "Check that this is the Kraka your host shows, then trust it.",
    "say.pair.web.key": "Identity key",
    "say.pair.web.link": "Pairing link",
    "say.pair.web.no_invite": "Open the pairing link your host printed, or paste it here.",
    "say.pair.web.request": "Ask the host to let this browser in.",
    "say.pair.web.step.approve": "Approve on the host",
    "say.pair.web.step.identify": "Confirm the host",
    "say.pair.web.step.request": "Request access",
    "say.pair.web.stopped":
      "Pairing is paused. Resume when you are ready to approve it on the host.",
    "say.pair.web.title": "Connect this browser to Kraka",
    "say.pair.withheld":
      "The pairing code was already shown and cannot be shown again. Generate a new one.",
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
    "say.park.call_not_started": "Did not start.",
    "say.park.call_start_unseen": "Kraka did not see it start.",
    "say.park.call_started_unknown":
      "Started; the result is unknown: it may have finished, partly finished, or not started.",
    "say.park.code_resumable":
      "An interrupted script can be resumed: calls that have a result are not redone, calls whose result is unknown are not redone automatically, and the model decides whether to resume.",
    "say.park.continue_explain":
      "Starts a new turn: the model is told which call results are unknown and checks before going on. You can add a note.",
    "say.park.continue_unavailable":
      "Cannot continue now (already continued, rewound, not the last turn, a turn is running, or there is no executor).",
    "say.park.diff_is_evidence":
      "Kraka does not verify how far interrupted calls got; this diff is only supporting evidence.",
    "say.park.diff_pending": "Comparing what changed in the workspace since…",
    "say.park.failed_no_continue": "A failed turn cannot be continued; retry or rewind instead.",
    "say.park.jobs_ended": "Background jobs that ended with it: {labels}",
    "say.park.no_auto": "Kraka did not continue automatically and did not redo anything.",
    "say.park.queue_held": "Queued inputs are on hold until you release them.",
    "say.park.retry_explain": "Rewinds to before this turn and sends the original input again.",
    "say.park.rewind_explain": "Rewinds to before this turn without resending.",
    "say.park.step_accepted": "The model's reply had started arriving but did not finish.",
    "say.park.step_not_sent": "The request was not sent.",
    "say.park.step_unknown": "The request may have been sent; no reply arrived.",
    "say.park.subagents":
      "{n} sub-agents were interrupted; talk to the main agent, or open one to continue it.",
    "say.park.title_failed": "This turn failed",
    "say.park.title_interrupted": "This turn was interrupted: {reason_text}",
    "say.park.unknown_result": "Result unknown",
    "say.park.waits_voided": "{n} approvals or questions that were waiting were voided.",
    "say.place.cleaned": "Cleaned up, recreated in place before the next turn starts",
    "say.place.config_pending": "Config awaiting confirmation",
    "say.place.dir": "Directory {name}",
    "say.place.primary": "Main checkout {branch}",
    "say.place.worktree": "Worktree {branch}",
    "say.plat.hint.arch": "No sandbox is available on this processor architecture.",
    "say.plat.hint.kernel_too_old":
      "The kernel is older than 5.12: upgrade it, or accept asking for every command.",
    "say.plat.hint.no_namespaces": "WSL1 lacks the needed isolation; use WSL2.",
    "say.plat.hint.syscalls_blocked":
      "This looks like a container that forbids nested isolation. If the container is your boundary, you can switch to full access.",
    "say.plat.hint.userns_apparmor":
      "This system restricts unprivileged user namespaces. An administrator can install an AppArmor profile for Kraka.",
    "say.plat.hint.userns_disabled":
      "This system disables unprivileged user namespaces; an administrator decides whether to enable them.",
    "say.plat.linux.denial_maybe":
      "For files, it can only be said the sandbox may have caused the denial.",
    "say.plat.linux.placeholders":
      "While a command runs, empty directories and up to three files containing {{}} created by Kraka appear in the workspace and disappear afterwards.",
    "say.plat.macos.denyread_sockets":
      "If only part of a deny-read directory is opened, sockets under it still cannot be reached; open the whole entry and make it a writable root.",
    "say.plat.macos.no_local_ports": "Commands in the sandbox cannot open local ports.",
    "say.plat.macos.tls_trust":
      "Some tools cannot reach HTTPS in the sandbox because the system certificate service is blocked.",
    "say.plat.macos.tmp_sockets":
      "Commands in the sandbox cannot use local sockets in temporary directories.",
    "say.plat.macos.unsupported_in_sandbox":
      "Not available in the sandbox: programs with their own sandbox, open and osascript, sign-ins that launch a browser, container runtimes, clipboard, file watching, git over SSH, and signing or keychain build steps.",
    "say.plat.sandbox_missing":
      "No sandbox is available on this machine, so every command will ask first.",
    "say.plat.windows.limits":
      "Known limits on Windows: repositories created deep in the workspace are not fully protected until the next scan; the low-bandwidth name-resolution side channel is not blocked; the egress proxy is outside system isolation; the install directory is readable and executable in the sandbox; one system-provided directory is writable; the whole registry is readable.",
    "say.plat.windows.no_sandbox":
      "No sandbox is available on this platform, so every command will ask first.",
    "say.poai.first_login":
      "You're using your ChatGPT plan: eligible requests in this app use your ChatGPT plan, which you can manage in ChatGPT settings.",
    "say.poai.using_plan": "Using ChatGPT plan",
    "say.policy.full_access_warn":
      'Full access: no sandbox and no questions; protected paths do not apply, and "ask" command rules become deny.',
    "say.policy.preset.ask":
      "Asks before every action with side effects unless already granted; approved commands still run in the sandbox.",
    "say.policy.preset.full_access": "No boundary, no questions.",
    "say.policy.preset.unattended": "Never asks; anything beyond the sandbox is denied.",
    "say.policy.preset.workspace_auto":
      "Does anything inside the sandbox without asking; asks only to go beyond it.",
    "say.port.allow_any_request":
      "Any device with restricted permission or higher can send any request to it through forwarding, and dev servers will treat them as local.",
    "say.port.allow_port_not_program":
      "This allows a port number, not a program: if a different program listens later, it is allowed too.",
    "say.port.devserver_sandboxed":
      "With the default policy, a dev server started in the sandbox cannot be previewed.",
    "say.port.static_only": "Previews on the web show static pages only; page scripts do not run.",
    "say.power.description": "While conversations are running.",
    "say.power.keep_awake": "Keep awake while working",
    "say.power.keep_awake_hint":
      "While a conversation runs and Kraka is open, the computer does not go to sleep. Closing a laptop’s lid still puts it to sleep.",
    "say.power.title": "Power",
    "say.progress.checkpoint":
      "Capturing the previous turn's checkpoint ({files_done}/{files_total})",
    "say.progress.compacting": "Compacting context",
    "say.progress.quiet": "No activity for {minutes} minutes",
    "say.progress.retry_wait": "Retrying in {seconds}s ({class_text})",
    "say.project.cleanup_note":
      "Only worktrees proven to have no changes and not in use right now are cleaned up. Their directories and the branches Kraka named are deleted. They stay registered and are recreated in place when needed. Those with no conversations in them are unregistered too.",
    "say.project.confirmed_digests": "{n} configurations confirmed",
    "say.project.none": "No project",
    "say.project.remove_body":
      "{n, plural, one {# conversation in this project will be deleted.} other {# conversations in this project will be deleted.}} Files on disk are not touched.",
    "say.project.remove_confirm":
      "Remove this project? Its workspaces are removed with it, and directories Kraka does not manage stay on disk. Worktrees Kraka created are deleted when proven to have no changes; the rest stay on disk. The project's policy, settings, grants and confirmed configurations stop applying.",
    "say.project.remove_counting": "Counting the conversations that would be deleted…",
    "say.project.remove_title": "Remove {name}?",
    "say.project.rename_hint": "Leave empty to use the folder name",
    "say.project.scratch_delete":
      "This is the last conversation in its temporary directory. After it is deleted, the directory is deleted if empty and stays on disk otherwise.",
    "say.project.scratch_note":
      "This conversation has no project and works in the temporary directory {root}. Once turned into a project, it is listed under projects and the directory stays where it is.",
    "say.push.notes":
      "Notifications only say something is waiting, without content; on iPhone add the page to the Home Screen first; notifications may be late or missing; each item is notified once.",
    "say.q.cut": "The question is long; only part is shown.",
    "say.q.unanswered_items": "Not answered yet: {items}",
    "say.q.undelivered": "The answer was not delivered",
    "say.queue.count": "{n} queued",
    "say.queue.held":
      "The queue is on hold ({reason_text}); queued inputs will not start automatically.",
    "say.queue.held_new_input_runs":
      "Inputs you send now start right away; those queued before the hold wait for you to release them.",
    "say.queue.paused": "Paused",
    "say.quota.about": "What each account has left, as its executor reports it.",
    "say.quota.balance": "Credits",
    "say.quota.failed": "Could not be read",
    "say.quota.left": "{span}: {percent}% left",
    "say.quota.none": "No account reports its limits",
    "say.quota.refresh": "Refresh",
    "say.quota.remaining": "Remaining",
    "say.quota.reported": "Reported by the provider",
    "say.quota.resets": "Resets {when}",
    "say.quota.risk":
      "This kind of lookup is not permitted by the provider's terms and may get the account restricted.",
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
    "say.rbk.agent_unaware": "It does not know the files were rolled back unless you tell it.",
    "say.rbk.agents":
      "Changes by {n} sub-agents in this workspace ({paths} paths) will be undone too; these sub-agents will be detached: {names}",
    "say.rbk.blocks_turns":
      "Turns that change files will not start until the rollback is finished or cancelled.",
    "say.rbk.cancelled": "Cancelled",
    "say.rbk.class_clean": "Will be restored",
    "say.rbk.class_conflict": "You changed it later; left alone for you to decide",
    "say.rbk.class_mixed": "Unclear whether someone else changed it; needs your confirmation",
    "say.rbk.class_uncovered": "Cannot be done: {why_text}",
    "say.rbk.copy_name": "Saved a copy as {copy_path}",
    "say.rbk.coverage_gap": "Unrecorded changes from these turns cannot be undone and will stay.",
    "say.rbk.db_reset_check":
      "If a rollback was unfinished then, its record is lost; please check the workspace.",
    "say.rbk.done": "Rollback finished.",
    "say.rbk.done_conflicts": "Rollback finished; {n} items need your decision.",
    "say.rbk.gap": "{turn}: a step was not recorded ({why_text})",
    "say.rbk.git_untouched": "A rollback does not change git state (commits, branches).",
    "say.rbk.not_covered":
      "Checkpoints do not include: wholly ignored directories, files over the size limit, changes outside the workspace, or git's own state.",
    "say.rbk.nothing": "There are no changes to roll back.",
    "say.rbk.separate_copy":
      "Sub-agent {name}'s changes in its own copy (branch {branch}) are left untouched.",
    "say.rbk.stalled": "The rollback did not finish: {reason_text}",
    "say.rbk.stalled_restart": "it was unfinished when Kraka restarted",
    "say.rbk.turns": "Changes from these turns will be undone: {turns}",
    "say.rbk.warn.baseline_not_ready":
      "The baseline is not ready: changes by commands and external agents are not recorded.",
    "say.rbk.warn.coverage_gap": "Some turns' changes were not fully recorded.",
    "say.rbk.warn.deps_manifest_touched":
      "Dependency manifests or lock files are affected: ignored dependency folders may no longer match the code.",
    "say.rbk.warn.git_state_not_restored":
      "The commit or branch then differs from now: a rollback does not restore git state.",
    "say.rbk.warn.interrupted_paths":
      "Some paths were recorded by the rescan after a restart and need item-by-item confirmation.",
    "say.rbk.warn.other_writers":
      "Other conversations are working in this directory, or some paths have unclear ownership.",
    "say.rbk.warn.scope_differs":
      "The target checkpoint's scope differs from now (another workspace, or the baseline was rebuilt).",
    "say.rbk.warn.separate_copies":
      "Some sub-agents work in their own copies; their changes are not part of this rollback.",
    "say.rbk.warn.subagent_changes": "The plan includes paths changed by sub-agents.",
    "say.rbk.warn.uncovered_paths": "Some paths cannot be restored.",
    "say.rbk.warn.unknown": "Note: {w}",
    "say.rbk.warn.workspace_busy": "A turn or job is running, so applying now would be refused.",
    "say.rbk.workspace_confirm":
      "This restores the whole workspace to that point, including changes by every conversation and by you.",
    "say.recent.adding": "Added when you send",
    "say.recent.title": "Recent folders",
    "say.redact.copies": "The same text also appears here; you can remove these too: {places}",
    "say.redact.forks_keep_summary":
      "This content will also disappear from forks, but summaries already in those forks may contain it.",
    "say.redact.handoffs": "These handoffs also contain it and will not change.",
    "say.redact.not_everywhere":
      "If the same content also appears in compaction summaries, handoffs or the model's later replies, it stays there.",
    "say.relocate.agent_handoff":
      "{executor}'s session cannot be taken to another directory, so the move goes through a handoff. What cannot be carried over is listed below.",
    "say.relocate.boundary":
      "A move is a boundary for rewinding the conversation. After it, rewind, retry, and edit and resend cannot reach turns from before the move. To go back, fork from that turn.",
    "say.relocate.carried": "{n} paths will be taken along",
    "say.relocate.carry_option": "Take this conversation's uncommitted changes along",
    "say.relocate.children": "Sub-agents moving with it: {names}",
    "say.relocate.children_stay": "Sub-agents staying in their own worktrees: {names}",
    "say.relocate.files_stay":
      "Files do not follow on their own unless you choose to take changes along. Ignored files are not taken even then.",
    "say.relocate.interrupt_first": "A turn is still running. Stop it first, then move?",
    "say.relocate.kernel_lossless":
      "The Kraka kernel keeps using the same record, so no context is lost.",
    "say.relocate.left": "{n} paths stay where they are",
    "say.relocate.no_target": "This project has no other workspace to move to.",
    "say.remote.daemon_cert":
      "For desktop and command-line clients; browsers do not accept its certificate.",
    "say.remote.listening_cert_issue": "Listening, but the certificate needs attention.",
    "say.remote.secret_via_third_party":
      "This connection goes through a third party that can see the keys you enter. Enter them on the computer running Kraka instead.",
    "say.remote.termination_is_declaration":
      "Where the encryption ends is your declaration; Kraka cannot verify it.",
    "say.remote.third_party":
      "It can see conversation content and impersonate your devices within restricted permission. Devices coming through it are capped at Restricted.",
    "say.remote.wildcard": "This port is open on every network this machine is connected to.",
    "say.repo.ahead": "{n} to push",
    "say.repo.barrier.detached": "The checkout is not on a branch. Switch to one to commit.",
    "say.repo.barrier.none": "This directory is not a git repository.",
    "say.repo.barrier.shared":
      "This conversation works in the main checkout. Committing from here needs its own worktree.",
    "say.repo.base_search": "Find a branch",
    "say.repo.branch_busy": "Branches can be switched once the reply finishes",
    "say.repo.branch_current": "Current",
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
    "say.repo.empty.branch": "No changes on this branch yet",
    "say.repo.empty.round": "The latest turn changed no files",
    "say.repo.empty.working": "Nothing uncommitted",
    "say.repo.files": "{n, plural, one {# file} other {# files}}",
    "say.repo.heading.branch": "Changes on this branch",
    "say.repo.heading.round": "Changes from the latest turn",
    "say.repo.heading.working": "Uncommitted changes",
    "say.repo.link_placeholder": "Paste a pull request link or number",
    "say.repo.message": "Commit message",
    "say.repo.no_branches": "No branches match",
    "say.repo.no_checks": "No checks",
    "say.repo.no_pulls": "No pull request is linked to this conversation",
    "say.repo.none": "None",
    "say.repo.panel": "Repository",
    "say.repo.pr_body": "Description (optional)",
    "say.repo.pr_title": "Pull request title",
    "say.repo.publish_failed": "Publish failed",
    "say.repo.publishing": "Publishing…",
    "say.repo.pull.closed": "Closed",
    "say.repo.pull.draft": "Draft",
    "say.repo.pull.merged": "Merged",
    "say.repo.pull.open": "Open",
    "say.repo.pull.unknown": "State unknown",
    "say.repo.scope.branch": "This branch",
    "say.repo.scope.round": "Latest turn",
    "say.repo.scope.working": "Uncommitted",
    "say.repo.scope_base": "Compared with {base}",
    "say.repo.selected": "{n} of {total} selected",
    "say.repo.signal.behind": "{n} behind",
    "say.repo.signal.dirty": "{n, plural, one {# change} other {# changes}}",
    "say.repo.signal.idle": "Repository",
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
    "say.review.card": "Review comments ({n})",
    "say.review.choose_conv":
      "Several conversations changed these paths. Which conversation should get the comments?",
    "say.review.draft_local": "Review comment drafts are stored only on this device.",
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
    "say.search.lagging": "The most recent content may not be searchable yet.",
    "say.sec.admins":
      "Administrators of this machine and anyone who can physically reach it are outside what Kraka protects against.",
    "say.sec.daemon_compromised":
      "If the Kraka service is compromised, your credentials, your conversations and the power to approve actions are lost together.",
    "say.sec.data_unencrypted":
      "The data directory is not encrypted. Do not keep it in a location that is synced or backed up elsewhere.",
    "say.sec.injection":
      "Kraka cannot recognize instructions hidden in content; the labels on outside content are only hints.",
    "say.sec.same_user":
      "Other programs running as the same system user can read and change Kraka's data and use Kraka as you.",
    "say.set.conversation_ops":
      "When off, agents cannot list, read, send input to or create top-level conversations; conversations they already created stay.",
    "say.set.devices": "The browsers and computers that reach this environment.",
    "say.set.executors": "The coding agents this environment can run.",
    "say.set.general": "Settings that apply across Kraka.",
    "say.set.ignored_small_files":
      "Small ignored files (such as .env) are copied into Kraka's data directory as part of checkpoints. Related settings: checkpoint.include_ignored_files, workspace.ignored_file_max_bytes.",
    "say.set.looks_like_secret":
      "This value looks like a secret. Settings stay in the record permanently and cannot be deleted. Save anyway?",
    "say.set.net_local_services":
      "To let sandboxed commands reach local or private-network services, issue a grant naming the host and port.",
    "say.set.notice_text_missing":
      "This version's interface lacks the explanation for this setting, so it cannot be changed from the default yet.",
    "say.set.page.about": "About",
    "say.set.page.appearance": "Appearance",
    "say.set.page.devices": "Devices",
    "say.set.page.executors": "Executors",
    "say.set.page.general": "General",
    "say.set.page.keys": "Shortcuts",
    "say.set.page.usage": "Usage",
    "say.set.pi_user_extensions":
      "When off, Pi loads only built-in extensions and Kraka's: model providers, tools and commands from your extensions are gone, in exchange for no actions outside the gate, no extra processes, and no argument rewriting.",
    "say.set.quit": "When quitting with conversations running",
    "say.set.quit.ask": "Ask",
    "say.set.quit.keep": "Keep them running",
    "say.set.quit.stop": "Stop them",
    "say.set.region": "Language and Time",
    "say.set.region_description": "The language of the interface and how times are written.",
    "say.set.running_default": "Currently running with the default",
    "say.set.sandbox_item_ignored": "This item was ignored",
    "say.set.save_error": "Changes could not be saved. Try again.",
    "say.set.search": "Search settings",
    "say.set.search_none": "No setting matches.",
    "say.set.timers_max_pending":
      "Setting it to 0 turns timers off: agents can no longer set a time to wake themselves.",
    "say.set.title": "Settings",
    "say.set.tool_mode": "Tool mode",
    "say.set.tool_mode_auto": "Automatic (per model)",
    "say.set.tool_mode_auto_explain": "Uses the mode each model's profile chooses.",
    "say.set.tool_mode_cache_miss":
      "After a change, tools are declared again at the start of the next turn, and that one request cannot use the prompt cache.",
    "say.set.tool_mode_code_only_explain":
      "Only scripts, questions, skills, delegation and messages to sub-agents are declared directly; every other tool is called from a script.",
    "say.set.tool_mode_direct_explain":
      "The model calls tools directly and writes no scripts; tools that are not declared directly are found first and then called by name.",
    "say.set.tool_mode_kernel_only":
      "Applies only to the Kraka kernel; external agents are not affected.",
    "say.set.tool_mode_mixed_explain":
      "The model can call tools directly and can also write scripts that call tools.",
    "say.set.tool_mode_next_turn":
      "Takes effect from the next turn; a turn that is running is not changed.",
    "say.set.windows_isolation_off": "System isolation is off: every command will ask first.",
    "say.share.future_content":
      "Content that appears in this conversation before expiry will also be visible.",
    "say.share.link_once": "The link is shown only this once.",
    "say.share.not_redacted":
      "Content is not redacted automatically; any secret that appeared in the conversation will be visible.",
    "say.share.reach": "The recipient must be able to reach your Kraka.",
    "say.share.scan_best_effort":
      "The scan is best-effort pattern matching: finding nothing does not mean there are no secrets.",
    "say.share.scan_failed":
      "The scan could not finish, so no possible secrets are listed this time. Content is not masked automatically.",
    "say.share.subagents_hidden":
      "Sub-agent conversations are not shared; only the summary on their cards is visible.",
    "say.share.third_party_sees":
      "If opened through a third-party entry point, that third party can also see this conversation.",
    "say.share.until_opened":
      "A link that has not been opened does not survive a Kraka restart or upgrade and must be regenerated.",
    "say.share.viewer_banner": "You are viewing a read-only share of this one conversation.",
    "say.start.base": "From {name}",
    "say.start.build_in": "What should we build in {project}?",
    "say.start.executors": "Executor",
    "say.start.in_use": "{n, plural, one {# conversation} other {# conversations}} here",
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
    "say.term.close_ends_all":
      "Closing the terminal ends everything it started, including background processes; so do Kraka restarts and upgrades.",
    "say.term.kraka_unavailable":
      "A remote device has used this terminal, so the Kraka command is unavailable here.",
    "say.term.reopened":
      "Session reopened: after Kraka restarted, the screen was restored from a snapshot; programs in it had ended, and a new shell started in the same directory.",
    "say.term.resize_differs":
      "After a resize, earlier content may look different on other devices.",
    "say.term.scrollback":
      "Kraka keeps only about two to three thousand lines of scrollback by default.",
    "say.term.windows_limits":
      "On Windows: output is re-encoded by the console, lines may repeat after a resize, and the current directory is unknown.",
    "say.threads.archived": "Archived",
    "say.threads.archived_empty": "No archived conversations",
    "say.threads.badge.answer": "Input",
    "say.threads.badge.approval": "Approval",
    "say.threads.badge.check": "Done",
    "say.threads.badge.failure": "Failed",
    "say.threads.badge.plan": "Plan",
    "say.threads.badge.preparation": "Setting up",
    "say.threads.badge.quota": "Limited",
    "say.threads.badge.unknown": "Unknown",
    "say.threads.badge.wait": "Waiting",
    "say.threads.badge.work": "Working",
    "say.threads.card.branch": "Branch",
    "say.threads.card.project": "Project",
    "say.threads.clear": "Nothing needs you",
    "say.threads.clear_working":
      "{n, plural, one {# conversation is still working. It comes back here when it needs you or finishes.} other {# conversations are still working. They come back here when they need you or finish.}}",
    "say.threads.partial": "Some environments have not answered, so results may be missing.",
    "say.threads.reason.busy": "Can't snooze while it is working or waiting for approval",
    "say.threads.reason.outdated": "This environment needs an update for this action",
    "say.threads.reason.permission": "Needs permission to send in this conversation",
    "say.threads.rounds": "{n, plural, one {# turn running} other {# turns running}}",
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
    "say.tier.capped_by_entry":
      "This device is capped at Restricted (a web device, or connected through a third-party entry point).",
    "say.tier.conv_not_enforced_assurance":
      "This conversation's executor has no enforced sandbox, so a restricted device cannot drive it.",
    "say.tier.conv_not_enforced_full_access":
      "This conversation uses full access, so a restricted device cannot drive it.",
    "say.tier.need_full": "Needs full permission",
    "say.tier.need_local": "Must be done on the computer running Kraka",
    "say.tier.need_restricted": "Needs restricted permission or higher",
    "say.tier.worktree_dirty":
      "It has uncommitted changes, so a restricted device cannot remove it.",
    "say.time.at": "{at, time}",
    "say.time.days": "{n}d",
    "say.time.hours": "{n}h",
    "say.time.minutes": "{n}m",
    "say.time.now": "now",
    "say.tl.agent_says": "The agent says",
    "say.tl.anomaly":
      "This item breaks rules the Kraka kernel must follow (not a sign of malice by the agent): {rules}",
    "say.tl.answer_placeholder": "Type your answer",
    "say.tl.arguments": "Arguments",
    "say.tl.attachment": "{name} · {size}",
    "say.tl.batch": "{verb} · {n} calls",
    "say.tl.blob_gone": "This content was deleted or cleaned up and cannot be retrieved.",
    "say.tl.blob_hash_mismatch": "The retrieved content failed its checksum and was not shown.",
    "say.tl.callout.caution": "Caution",
    "say.tl.callout.danger": "Danger",
    "say.tl.callout.details": "Details",
    "say.tl.callout.important": "Important",
    "say.tl.callout.info": "Info",
    "say.tl.callout.note": "Note",
    "say.tl.callout.tip": "Tip",
    "say.tl.callout.warning": "Warning",
    "say.tl.cause.agent_input": "From the agent in the conversation {title}",
    "say.tl.cause.agent_input_deleted": "From the agent in a conversation that was deleted",
    "say.tl.cause.compact": "Compact context",
    "say.tl.cause.continue": "Continuing the interrupted turn",
    "say.tl.cause.fork_input": "Input given when forking",
    "say.tl.cause.from_parent_agent": "From the main conversation's agent",
    "say.tl.cause.from_you_at": "From you, via @ in the main conversation",
    "say.tl.cause.interject_overflow": "From an interjection that was not delivered in time",
    "say.tl.cause.job_ended": 'Background job "{label}" finished; a turn started automatically',
    "say.tl.cause.model_switch": "Switch model: {model}",
    "say.tl.cause.spontaneous": "The agent started working again on its own after finishing",
    "say.tl.cause.subagent_reply": "Sub-agent {name} replied",
    "say.tl.cause.timer": "A timer this conversation set for itself came due. {note}",
    "say.tl.cause.unknown": "A turn started by the system ({kind})",
    "say.tl.changed_files": "{n, plural, one {# changed file} other {# changed files}}",
    "say.tl.child.cancelled": "Stopped",
    "say.tl.child.completed": "Done",
    "say.tl.child.failed": "Failed",
    "say.tl.child.queued": "Queued",
    "say.tl.child.waiting": "Needs approval",
    "say.tl.child.working": "Working",
    "say.tl.code": "Code",
    "say.tl.compacted_kernel":
      "Earlier history was compacted into a summary ({trigger_text}, about {freed, tokens} tokens freed)",
    "say.tl.compacted_observed":
      "It compacted its context here; Kraka does not know what it still remembers.",
    "say.tl.composing": "Writing the call to {name}",
    "say.tl.context_note": "Added to context: {label_text} ({bytes, bytes})",
    "say.tl.copied": "Copied",
    "say.tl.copy": "Copy",
    "say.tl.delegation_note": "Instructions given when delegating",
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
    "say.tl.editing_queued": "Editing in the composer",
    "say.tl.elapsed": "Worked for {time}",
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
    "say.tl.fallback_english": "English original",
    "say.tl.fresh": "New session",
    "say.tl.from_restricted_device": "From a restricted device",
    "say.tl.hook": "Hook {hook_id} ({event}): {effect_text}, {duration_ms, duration}",
    "say.tl.image": "Image",
    "say.tl.image_blocked": "Image not loaded: {url}",
    "say.tl.inherited_block": "Inherited history",
    "say.tl.inherited_turns": "{n, plural, one {# inherited turn} other {# inherited turns}}",
    "say.tl.inspect_approximate":
      "The original profile cannot be rebuilt exactly; below is an approximation from current data.",
    "say.tl.inspect_current":
      "The original profile snapshot is gone; rebuilt from current data, and the digest matches.",
    "say.tl.inspect_external": "This agent does not expose what it sends to the model.",
    "say.tl.inspect_mismatch":
      "The rebuilt request does not match the recorded digest; it is only approximate.",
    "say.tl.label": "Conversation",
    "say.tl.late": "Arrived after the turn ended",
    "say.tl.link_blocked": "This link cannot be opened: {url}",
    "say.tl.loading": "Loading…",
    "say.tl.loading_older": "Loading earlier turns…",
    "say.tl.malformed": "Malformed content",
    "say.tl.mark.cleared": "Context cleared",
    "say.tl.mark.compact_failed": "Context compaction failed",
    "say.tl.mark.compacted": "Context compacted",
    "say.tl.mark.compacting": "Compacting context",
    "say.tl.mark.forked": "Forked from another conversation",
    "say.tl.mark.switched": "Switched to {name}",
    "say.tl.milliseconds": "{n} ms",
    "say.tl.minutes_seconds": "{m}m {s}s",
    "say.tl.more_files": "{n, plural, one {# more file} other {# more files}}",
    "say.tl.more_work": "{n} more",
    "say.tl.native_subagent":
      "{executor}'s own sub-agent: viewable, but you cannot talk to it or stop it separately",
    "say.tl.no_output": "No output",
    "say.tl.not_in_context": "No longer in the model's context",
    "say.tl.note_back": "Back to reference {n}",
    "say.tl.note_ref": "Footnote {n}",
    "say.tl.notes": "Footnotes",
    "say.tl.observed": "Observed from the agent",
    "say.tl.opaque": "Unreadable content of {bytes, bytes} ({native_kind})",
    "say.tl.opaque_unknown_size": "Unreadable content of unknown size ({native_kind})",
    "say.tl.output": "Output",
    "say.tl.pending_above": "Waiting for you above",
    "say.tl.pending_below": "Waiting for you below",
    "say.tl.plan_progress": "Tasks {done}/{total}",
    "say.tl.queued": "Queued",
    "say.tl.reasoning_hidden": "Reasoning not provided; {opaque_bytes, bytes} of opaque content",
    "say.tl.redacted": "This content was removed",
    "say.tl.refusal": "The model refused",
    "say.tl.request.answered": "Answered",
    "say.tl.request.approved": "Approved",
    "say.tl.request.command": "Run a command",
    "say.tl.request.declined": "Declined",
    "say.tl.request.expired": "No longer needed",
    "say.tl.request.file": "Change files",
    "say.tl.request.other": "Use a tool",
    "say.tl.request.secret": "The agent needs a secret",
    "say.tl.request.secret_saved": "Saved securely",
    "say.tl.result": "Result",
    "say.tl.revert_body": "This turn is removed and the message returns to the composer.",
    "say.tl.revert_files_hint": "File changes made since then are undone too",
    "say.tl.revert_title": "Edit from here?",
    "say.tl.revert_turns":
      "This turn and the {n, plural, one {turn} other {# turns}} after it are removed, and the message returns to the composer.",
    "say.tl.rewind": "Rewound to before this turn ({turns} turns removed)",
    "say.tl.rewind_conflicts":
      "The file rollback has conflicts; resolve them in the rollback panel.",
    "say.tl.rewind_native_failed":
      "The native session could not be rewound. Start a new native session with the next input, or undo the file rollback.",
    "say.tl.rewind_native_restart": "Its native session will be restarted with the next input.",
    "say.tl.rewound_turns": "{n} rewound turns",
    "say.tl.saving_previous_turn": "Saving the previous turn's files",
    "say.tl.seconds": "{n}s",
    "say.tl.sending": "Sending",
    "say.tl.show_less": "Show less",
    "say.tl.show_more": "Show all",
    "say.tl.skipped_entries": "{n} records this version does not recognize are not shown.",
    "say.tl.sources": "Sources",
    "say.tl.start": "The conversation starts here.",
    "say.tl.steer": "Steer",
    "say.tl.steer_pending": "Steer · waiting to be read",
    "say.tl.steps": "{n, plural, one {# step} other {# steps}}",
    "say.tl.steps_denied": "{n} denied",
    "say.tl.steps_failed": "{n} failed",
    "say.tl.steps_files": "{n, plural, one {# file changed} other {# files changed}}",
    "say.tl.steps_unapproved": "{n} ran without approval",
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
    "say.tl.superseded": "Retried; this attempt's content was not used",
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
    "say.tl.turn_actions": "Turn actions",
    "say.tl.unfinished": "Unfinished",
    "say.tl.unreadable": "Some content is no longer readable",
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
    "say.tool.assurance_derived":
      "Inferred from the agent's declared sandbox; Kraka saw no evidence for this run.",
    "say.tool.authz_approval": "Approved by you",
    "say.tool.authz_executor_self": "Allowed by the agent itself",
    "say.tool.authz_grant": "Under an existing grant",
    "say.tool.authz_policy": "Allowed by policy",
    "say.tool.authz_sandbox": "Inside the sandbox; no need to ask",
    "say.tool.background": "Running in the background",
    "say.tool.code_call_not_redone":
      "Not redone: the script was told the call was interrupted, and the script decides whether to do it again.",
    "say.tool.code_call_not_started":
      'Did not start last time. If the script issues it again, it is under "Calls this time".',
    "say.tool.code_call_reused": "Result reused; not run again",
    "say.tool.code_calls_before": "Calls from last time",
    "say.tool.code_calls_now": "Calls this time",
    "say.tool.code_model_sees_output":
      "The model sees only what this script printed, not the calls below.",
    "say.tool.code_resumed": "This script was resumed",
    "say.tool.code_resumes": "Resumes an earlier script",
    "say.tool.denied": "Denied: {why_text}",
    "say.tool.diff_is_preview": "Preview (as of the request)",
    "say.tool.file_changed_elsewhere": "The file was changed elsewhere, so it was not written.",
    "say.tool.file_not_read": "The file has not been fully read, so it was not written.",
    "say.tool.files_more": "{files_count} files changed; only some are listed",
    "say.tool.hosted_by_provider": "Run by the model provider",
    "say.tool.hosted_net_note": "Run by the model provider; not subject to local network policy.",
    "say.tool.ignored_result": "Duplicate result, not used",
    "say.tool.incomplete": "Incomplete: not a call, and it did not run.",
    "say.tool.input_cut": "Arguments are long; only part is shown",
    "say.tool.input_invalid": "Invalid arguments; it did not run",
    "say.tool.no_live_output": "This agent gives no output until the tool finishes.",
    "say.tool.no_preview": "No preview",
    "say.tool.not_a_call": "Not a complete call; it did not run.",
    "say.tool.output_skipped":
      "{bytes, bytes} of output skipped (full output available afterwards)",
    "say.tool.output_truncated": "Output truncated; the full output is {total_bytes, bytes}",
    "say.tool.patch_partial": "The patch was only partly applied",
    "say.tool.plan_rejected": "The plan was not approved; still in plan mode.",
    "say.tool.result_cancelled": "Cancelled before it started",
    "say.tool.result_timeout": "Timed out",
    "say.tool.result_unknown":
      "Interrupted. The result is unknown: it may have finished, partly finished, or not started.",
    "say.tool.skipped_denied": "{n} items were not listed because of the deny-read list",
    "say.tool.unapproved": "Ran without approval",
    "say.tool.via_library": "Called through the tool library",
    "say.trust.banner_project_changed":
      "This workspace's configuration matches none confirmed for this project. It is not read until you confirm it.",
    "say.trust.banner_project_untrusted":
      "You have not confirmed this project's configuration. Kraka reads none of it, and executors that cannot be made to ignore it will not start here.",
    "say.trust.cannot.agent_reads_later":
      "Kraka cannot observe when an external agent reads its config.",
    "say.trust.cannot.non_config_text":
      '"Instructions" inside source code, docs or web pages are not covered by trust.',
    "say.trust.cannot.programs_not_in_digest":
      "Programs run by hooks and MCP are not all covered: make lint runs the Makefile and everything it calls; npx -y … may fetch new code from the network on each start.",
    "say.trust.cannot.symlinks":
      "For symlinks pointing outside the repository, the target content is not covered.",
    "say.trust.cannot.unlisted_paths":
      "If an executor reads config not in Kraka's list, changes to it will not trigger reconfirmation.",
    "say.trust.compared_with":
      "Below are the differences from the closest of the {total} configurations confirmed for this project.",
    "say.trust.diff_added": "Added",
    "say.trust.diff_changed": "Changed",
    "say.trust.diff_removed": "Removed",
    "say.trust.hooks_unrestricted":
      "This machine has no sandbox: this repository's hooks will run with all of your permissions.",
    "say.trust.mcp_unsandboxed":
      "MCP servers run outside any sandbox; trusting means agreeing that Kraka will run their commands automatically.",
    "say.trust.memory_untrusted":
      "Instruction files and memories are ways for untrusted content to enter the context.",
    "say.trust.no_comparable": "No confirmed list to compare with; showing everything.",
    "say.trust.project_scope":
      "Once you confirm, every workspace in this project with the same configuration is trusted.",
    "say.trust.skipped_this_turn": "Repository config not loaded this turn",
    "say.trust.tool_descriptions":
      "Tool descriptions from servers enter the model's context and can carry injected instructions.",
    "say.trust.what_you_trust":
      "You are trusting configuration: each item above will take effect; code still runs only in the sandbox.",
    "say.turn.agent_working_unseen":
      "Its native turn is open; Kraka cannot see what it is doing right now",
    "say.turn.plan_mode_agent":
      "This is the agent's own plan mode; Kraka cannot see how it works in it. When it asks to leave the plan, Kraka passes the request to you for approval.",
    "say.turn.ref": 'The turn at {time} ("{first_line}")',
    "say.turn.stop_sending": "Sending stop…",
    "say.turn.stop_unconfirmed":
      "Could not confirm it stopped: its processes may still be working.",
    "say.turn.stopping": "Stop requested, not yet confirmed",
    "say.upg.irreversible":
      "After this upgrade is committed, the current version can no longer open this data.",
    "say.upg.rolled_back": "The upgrade did not succeed and was rolled back: {reason}",
    "say.upg.will_interrupt":
      "This will interrupt {turns} running turns and reopen {terminals} terminals.",
    "say.usage.api_estimate": "API estimate",
    "say.usage.at_least": "At least {n}",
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
    "say.usage.cost_estimate": "estimate",
    "say.usage.cost_partial":
      "Amounts exclude subscription usage, models without prices, and requests beyond the base pricing tier.",
    "say.usage.cost_reported_by": "Amount reported by {executor}",
    "say.usage.deleted_conv": "Deleted conversations",
    "say.usage.estimated": "Estimate; may be low",
    "say.usage.failed": "Usage could not be read.",
    "say.usage.kept_after_delete": "Usage details are kept for {days} days.",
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
    "say.usage.not_reported": "{executor} did not report usage for this turn",
    "say.usage.pending": "Usage is waiting for the final report",
    "say.usage.period.day": "Past 24h",
    "say.usage.period.label": "Period",
    "say.usage.period.month": "30 days",
    "say.usage.period.quarter": "90 days",
    "say.usage.period.week": "7 days",
    "say.usage.reported_by": "Reported by {executor}",
    "say.usage.share_cost": "{share} of cost",
    "say.usage.share_tokens": "{share} of tokens",
    "say.usage.subscription_no_money": "Subscription usage is not converted to money",
    "say.usage.sum.cached": "Cached input",
    "say.usage.sum.output": "Output",
    "say.usage.sum.processed": "Processed",
    "say.usage.sum.saved": "Cache savings",
    "say.usage.sum.uncached": "Uncached input",
    "say.usage.threads": "{n} conversations",
    "say.usage.token_count": "{n} tokens",
    "say.usage.total": "Total",
    "say.usage.unknown": "Unknown",
    "say.usage.unpriced_share": "{share} of tokens unpriced",
    "say.usage.with_agents": "Including sub-agents",
    "say.ws.baseline_building":
      "Taking the first backup: {files} files, {bytes, bytes} seen so far. Until it finishes, changes by commands and external agents cannot be rolled back.",
    "say.ws.baseline_stale": "The baseline is outdated and being rebuilt.",
    "say.ws.cleaned_rebuild":
      "This worktree was cleaned up. Recreate it before viewing files or changes, or opening a terminal.",
    "say.ws.git_dirty_approx": "The count of uncommitted paths may briefly be too high.",
    "say.ws.has_changes": "{n} uncommitted changes",
    "say.ws.last_conv_delete":
      "This is the last conversation in this worktree. After it is deleted, the worktree is cleaned up if it has no changes and kept if it has.",
    "say.ws.no_conversation": "No conversations in it",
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
    "why.avail.baseline_not_ready":
      "this workspace is still taking its first backup, so this turn cannot be rolled back",
    "why.avail.boundary_passed":
      "the next turn started changing files, so this checkpoint was abandoned",
    "why.avail.coverage_gap": "a step in this turn was not backed up, so it cannot be rolled back",
    "why.avail.daemon_restart": "Kraka restarted",
    "why.avail.disabled": "this feature is off",
    "why.avail.error": "an error occurred",
    "why.avail.executor_unconfirmed": "could not confirm the executor stopped",
    "why.avail.expired": "the checkpoint passed its retention period",
    "why.avail.failed": "the checkpoint failed",
    "why.avail.inherited": "this is history inherited from a fork",
    "why.avail.never_ran": "this turn never ran",
    "why.avail.no_space": "not enough disk space; this turn has no backup",
    "why.avail.not_ended": "this turn has not ended",
    "why.avail.not_reported": "the executor did not report usage",
    "why.avail.pending": "the checkpoint is still being captured",
    "why.avail.rewound_with_files": "this turn's changes were already undone by a rewind",
    "why.avail.scan_timeout": "the workspace is too large; the end-of-turn backup did not finish",
    "why.avail.store_reset": "the checkpoint database was reset",
    "why.avail.timeout": "it timed out",
    "why.avail.unavailable": "the checkpoint is unavailable",
    "why.avail.unknown": "not available now",
    "why.cleanup.changes": "has changes",
    "why.cleanup.in_use": "still in use",
    "why.cleanup.unknown": "cannot tell whether it has changes",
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
    "why.exec.no_credential": "no usable model credential",
    "why.exec.not_installed": "not installed",
    "why.exec.not_logged_in": "not signed in",
    "why.exec.probe_failed": "failed its checks",
    "why.exec.unknown": "unavailable now",
    "why.exec.version_unsupported": "this version is not supported",
    "why.model.endpoint_unreachable": "endpoint unreachable",
    "why.model.needs_login": "sign-in needed",
    "why.model.no_credential": "no usable credential",
    "why.model.policy_denied": "recently refused by the provider's policy",
    "why.model.unknown": "unavailable now",
    "why.quota.disabled": "quota lookup for this provider is off",
    "why.quota.expired": "that provider's sign-in expired (Kraka does not refresh it)",
    "why.quota.not_logged_in": "not signed in",
    "why.quota.not_observed": "no data yet",
    "why.quota.not_provided": "not provided by this provider",
    "why.quota.temporarily_unavailable": "temporarily unavailable",
    "why.quota.unknown": "unavailable",
  },
  zh: {
    "act.addp.add": "添加 {name}",
    "act.addp.back": "返回",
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
    "act.agent.merge": "并入",
    "act.agent.open": "打开子对话",
    "act.agent.stop": "叫停它",
    "act.agent.stop_tree": "全部停下",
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
    "act.ask.dismiss": "知道了",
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
    "act.common.confirm": "确认",
    "act.common.copy_id": "复制标识",
    "act.common.details": "细节",
    "act.common.keep": "不用了",
    "act.common.retry": "再试一次",
    "act.common.undo": "撤销",
    "act.composer.attach": "添加图片或文件",
    "act.composer.clear": "清空上下文",
    "act.composer.detach": "移除 {name}",
    "act.composer.model": "切换模型",
    "act.composer.release": "放行",
    "act.composer.send": "发送",
    "act.conn.copy_details": "复制详情",
    "act.conn.frames_on": "显示实时内容",
    "act.creation.dismiss": "移除",
    "act.ctx.compact": "压缩上下文",
    "act.ctxw.compact": "压缩",
    "act.desk.keep": "在后台继续运行",
    "act.desk.open": "打开 {name}",
    "act.desk.restart": "重新启动 Kraka 桌面",
    "act.desk.stop": "停下并退出",
    "act.dev.acknowledge": "知道了",
    "act.dev.activity": "看它做过什么",
    "act.dev.allow": "允许",
    "act.dev.connect": "连接设备",
    "act.dev.copy_address": "复制地址",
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
    "act.diag.export": "导出诊断包",
    "act.diff.accept_hunk": "接受这一块",
    "act.diff.reject_hunk": "拒绝这一块",
    "act.diff.view_recorded": "查看已记录的改动",
    "act.exec.back": "返回",
    "act.exec.check_again": "再检查一次",
    "act.exec.copy": "复制",
    "act.exec.forget": "移除",
    "act.exec.get": "下载",
    "act.exec.open": "打开",
    "act.exec.probe": "重新检查",
    "act.exec.sign_in": "登录",
    "act.exec.turn_off": "关闭",
    "act.exec.turn_on": "开启",
    "act.file.add_deny_read": "加入拒读清单",
    "act.fork": "从这里分叉",
    "act.frame.app_menu": "应用菜单",
    "act.frame.resize_sidebar": "调整边栏宽度",
    "act.frame.toggle_sidebar": "显示或隐藏边栏",
    "act.git.commit_and_merge": "提交这些改动并并入",
    "act.git.run_setup_in_terminal": "在终端里运行初始化命令",
    "act.git.setup_dont_wait": "不等了",
    "act.grant.issue": "新增授权",
    "act.grant.revoke": "撤销授权",
    "act.handoff.ask_next": "下次回复时再问我想做什么",
    "act.handoff.cancel": "撤销交接",
    "act.handoff.open": "换执行者",
    "act.handoff.proceed": "照样交接",
    "act.handoff.stop_reply": "停止当前回复",
    "act.handoff.switch_now": "确认切换",
    "act.handoff.undo_switch": "撤销切换",
    "act.handoff.use_window": "仍然使用这个模型",
    "act.input.queue": "排到下一轮",
    "act.input.queue_instead": "改为排到下一轮",
    "act.interject.resend": "再发一次",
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
    "act.list.collapse_all": "全部折叠",
    "act.list.copy_path": "复制路径",
    "act.list.dismiss": "关闭",
    "act.list.expand_all": "全部展开",
    "act.list.mark_read": "标为已读",
    "act.list.more": "更多操作",
    "act.list.new": "新对话",
    "act.list.new_in": "在 {name} 里新建对话",
    "act.list.new_scratch": "新建不挂项目的对话",
    "act.list.notices": "通知",
    "act.list.older": "更早的对话",
    "act.list.pin": "置顶",
    "act.list.project.add": "添加项目…",
    "act.list.remove": "删除…",
    "act.list.remove_confirm": "删除",
    "act.list.rename": "重命名",
    "act.list.show_archived": "显示已归档",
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
    "act.mcp.login": "登录",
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
    "act.model.adopt": "采用",
    "act.model.declare_no_tools": "把 {model} 声明为不支持工具",
    "act.new.full_access_for_conv": "为这个对话选完全放开",
    "act.notify.open_settings": "打开通知设置",
    "act.notify.test": "试一下",
    "act.pair.begin": "配对新设备",
    "act.pair.confirm": "确认配对",
    "act.pair.reject": "拒绝",
    "act.pair.request": "请求接入",
    "act.pair.restart": "重新开始",
    "act.pair.resume": "继续",
    "act.pair.trust": "信任这台主机",
    "act.pair.use_link": "使用链接",
    "act.pairx.hide_full": "收起",
    "act.pairx.reload": "重新加载",
    "act.pairx.show_full": "显示完整",
    "act.pairx.start_over": "重新开始",
    "act.park.continue": "继续",
    "act.park.retry": "重试",
    "act.park.rewind": "回退",
    "act.park.view_changes": "看此后工作区变了什么",
    "act.plat.known_limits": "此平台的已知限制",
    "act.poai.continue_with_chatgpt": "Continue with ChatGPT",
    "act.poai.manage_usage": "Manage usage",
    "act.poai.use_api_key": "改用 API key",
    "act.policy.choose": "为这个对话选策略",
    "act.port.ask_agent_unsandboxed": "让代理申请在沙箱之外运行它",
    "act.port.net_open": "把这个对话的网络设为不受限",
    "act.port.run_in_terminal": "自己在终端里起",
    "act.port.static_preview": "静态预览",
    "act.project.cleanup": "清理没改动的 worktree",
    "act.project.convert": "转成项目",
    "act.project.copy_path": "复制路径",
    "act.project.more": "{name} 的更多操作",
    "act.project.open": "项目页",
    "act.project.remove": "移除项目",
    "act.project.remove_confirm": "移除",
    "act.project.remove_more": "移除项目…",
    "act.project.rename": "改名",
    "act.project.rename_more": "重命名…",
    "act.q.skip": "跳过",
    "act.queue.collapse": "收起排队的消息",
    "act.queue.expand": "展开排队的消息",
    "act.queue.release": "放行排队的输入",
    "act.queue.resume": "继续",
    "act.queue.save": "保存",
    "act.queue.withdraw": "撤回",
    "act.quota.risk_info": "风险说明",
    "act.rbk.apply": "照计划改回",
    "act.rbk.before_turn": "回到这一轮之前",
    "act.rbk.cancel": "撤销",
    "act.rbk.go_elsewhere": "去那里撤销",
    "act.rbk.keep": "保留现状",
    "act.rbk.overwrite": "照计划覆盖",
    "act.rbk.restart_native": "下一条输入时另起原生会话",
    "act.rbk.resume": "接着做完",
    "act.rbk.save_copy": "另存一份再覆盖",
    "act.rbk.undo": "撤销这次回退",
    "act.rbk.undo_files": "撤销文件回退",
    "act.rbk.workspace_to": "把整个工作区回到某一刻",
    "act.recent.more": "更多…",
    "act.relocate.confirm": "搬过去",
    "act.relocate.open": "搬到别的工作区",
    "act.repo.branch": "切换分支",
    "act.repo.close_panel": "关闭面板",
    "act.repo.commit": "提交",
    "act.repo.commit_push": "提交并推送",
    "act.repo.commit_push_pull": "提交、推送并开 PR",
    "act.repo.create_branch": "新建分支「{name}」",
    "act.repo.dismiss": "好",
    "act.repo.link": "关联",
    "act.repo.open_panel": "改动与拉取请求",
    "act.repo.open_pull": "在浏览器打开",
    "act.repo.pull_behind": "拉取 {n} 个提交",
    "act.repo.pull_request": "开 PR",
    "act.repo.push": "推送",
    "act.repo.push_pull": "推送并开 PR",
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
    "act.start.binding": "选择执行者",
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
    "act.tl.hide_changes": "收起改动",
    "act.tl.inspect_step": "查看模型当时看到了什么",
    "act.tl.latest": "回到最新",
    "act.tl.more_choices": "更多选项",
    "act.tl.open_thread": "打开对话",
    "act.tl.remove_queued": "移除",
    "act.tl.revert_files": "连同文件一起回退",
    "act.tl.revert_keep": "保留文件改动",
    "act.tl.save_secret": "安全保存",
    "act.tl.send_now": "立即发送",
    "act.tl.submit": "提交",
    "act.tl.tool.copy_command": "复制命令",
    "act.tl.tool.copy_output": "复制输出",
    "act.tl.tool.open_link": "打开 {host}",
    "act.tl.view_changes": "查看改动",
    "act.tool.earlier_calls": "更早的调用",
    "act.tool.load_input": "显示完整的参数",
    "act.tool.open_script": "打开脚本",
    "act.tool.view_changes": "看实际改了什么",
    "act.trust.confirm": "信任这些配置",
    "act.trust.open": "确认信任",
    "act.trust.revoke_all": "撤回本项目的全部确认",
    "act.trust.revoke_one": "撤回这一份",
    "act.turn.edit": "编辑并重发",
    "act.turn.interrupt": "中断这一轮",
    "act.worktree.rebuild": "重建",
    "enum.ApprovalDelivery.delivered": "已送达",
    "enum.ApprovalDelivery.failed": "没有送达",
    "enum.ApprovalDelivery.moot": "它已不在等",
    "enum.ApprovalDelivery.not_applicable": "—",
    "enum.ApprovalDelivery.pending": "正在送达",
    "enum.AskMode.always": "有副作用的都问",
    "enum.AskMode.never": "不问",
    "enum.AskMode.on_escalation": "越界才问",
    "enum.Assurance.gate": "只有询问把关",
    "enum.Assurance.none": "没有限制",
    "enum.Assurance.os_executor": "该 agent 的沙箱",
    "enum.Assurance.os_kraka": "Kraka 的沙箱",
    "enum.AuthKind.api_key": "API key",
    "enum.AuthKind.chatgpt_oauth": "ChatGPT 订阅登录",
    "enum.AuthKind.none": "不需要认证",
    "enum.AuthzBy.approval": "你批准的",
    "enum.AuthzBy.executor_self": "由该 agent 自行放行",
    "enum.AuthzBy.grant": "已有授权",
    "enum.AuthzBy.policy": "策略允许",
    "enum.AuthzBy.sandbox": "沙箱之内",
    "enum.Baseline.absent": "还没有基线",
    "enum.Baseline.building": "正在建基线",
    "enum.Baseline.ready": "基线就绪",
    "enum.Baseline.stale": "基线过时，正在重建",
    "enum.CapabilityClass.agent_native": "该 agent 自己的请求",
    "enum.CapabilityClass.conversation": "操作别的对话",
    "enum.CapabilityClass.delegate": "委派给另一个执行者",
    "enum.CapabilityClass.exec": "在沙箱里运行命令",
    "enum.CapabilityClass.exec_unsandboxed": "在沙箱之外运行命令",
    "enum.CapabilityClass.fs_read": "读文件",
    "enum.CapabilityClass.fs_write": "写文件",
    "enum.CapabilityClass.mcp_tool": "使用 MCP 工具",
    "enum.CapabilityClass.net_connect": "连接网络",
    "enum.CapabilityClass.plan_exit": "离开计划模式",
    "enum.CapabilityClass.port_forward": "转发端口",
    "enum.CapabilityClass.protected_write": "改受保护的文件",
    "enum.CapabilityClass.repo_config": "启用仓库里的配置",
    "enum.CapabilityClass.unknown": "其他请求",
    "enum.CheckpointKind.action": "一次文件动作之前",
    "enum.CheckpointKind.baseline": "工作区的基线",
    "enum.CheckpointKind.review": "评审基准",
    "enum.CheckpointKind.safety": "回退之前的保底",
    "enum.CheckpointKind.turn": "一轮结束处",
    "enum.CheckpointState.abandoned": "已放弃",
    "enum.CheckpointState.captured": "可用",
    "enum.CheckpointState.capturing": "正在拍",
    "enum.CheckpointState.expired": "已过期",
    "enum.CheckpointState.unavailable": "不可用",
    "enum.ChildOmitted.nothing_trusted": "记录损坏，没有可信的部分",
    "enum.ChildOmitted.parent_partial": "主对话只导出了前一部分",
    "enum.ChildOmitted.unknown": "没有带上",
    "enum.CleanupOutcome.cleaned": "已清掉",
    "enum.CleanupOutcome.kept": "留着",
    "enum.CloseReason.auth_failed": "连接验证失败",
    "enum.CloseReason.device_expired": "这台设备已过期",
    "enum.CloseReason.device_revoked": "这台设备已被吊销",
    "enum.CloseReason.handshake_timeout": "连接验证超时",
    "enum.CloseReason.idle": "长时间没有活动",
    "enum.CloseReason.lagged_out": "这台设备落后太多",
    "enum.CloseReason.overloaded": "Kraka 太忙",
    "enum.CloseReason.protocol_error": "通信出错",
    "enum.CloseReason.remote_disabled": "远程访问已关闭",
    "enum.CloseReason.restart": "Kraka 正在重启",
    "enum.CloseReason.shutdown": "Kraka 关闭了",
    "enum.CloseReason.upgrade": "Kraka 正在升级",
    "enum.CloseReason.version_unsupported": "版本不兼容",
    "enum.CompactTrigger.auto": "自动",
    "enum.CompactTrigger.manual": "你要求的",
    "enum.Confidence.certain": "确定",
    "enum.Confidence.likely": "可能",
    "enum.Confidence.unknown": "不确定",
    "enum.ConfigClass.command": "命令",
    "enum.ConfigClass.external": "外部 agent 的配置",
    "enum.ConfigClass.hooks": "钩子",
    "enum.ConfigClass.instructions": "指令文件",
    "enum.ConfigClass.kraka_other": "Kraka 的其他配置",
    "enum.ConfigClass.mcp": "MCP 配置",
    "enum.ConfigClass.skill": "技能",
    "enum.ContextLabel.agent_reply": "子代理的回话",
    "enum.ContextLabel.command": "命令",
    "enum.ContextLabel.delegation": "委派的说明",
    "enum.ContextLabel.environment": "环境说明",
    "enum.ContextLabel.external_changes": "工作区的外部改动",
    "enum.ContextLabel.file_ref": "你引用的文件",
    "enum.ContextLabel.handoff": "交接单",
    "enum.ContextLabel.hook": "钩子给的内容",
    "enum.ContextLabel.interrupted": "上一轮被打断的说明",
    "enum.ContextLabel.memory": "记忆",
    "enum.ContextLabel.plan_mode": "计划模式的说明",
    "enum.ContextLabel.project_instructions": "项目指令",
    "enum.ContextLabel.reminder": "提醒",
    "enum.ContextLabel.reread": "压缩后重读的文件",
    "enum.ContextLabel.skill": "技能",
    "enum.ContextLabel.skill_catalog": "可用的技能清单",
    "enum.ContextLabel.tool_catalog": "工具库的清单",
    "enum.ContextLabel.unknown": "上下文注入",
    "enum.ConvPlace.new_worktree": "新 worktree",
    "enum.ConvPlace.primary": "主检出",
    "enum.ConvPlace.workspace": "已有的 worktree",
    "enum.ConvStatus.failed": "失败",
    "enum.ConvStatus.held": "队列停住",
    "enum.ConvStatus.idle": "空闲",
    "enum.ConvStatus.interrupted": "被打断",
    "enum.ConvStatus.running": "在跑",
    "enum.ConvStatus.stopping": "正在停止",
    "enum.ConvStatus.unbound": "没有执行者",
    "enum.ConvStatus.waiting_agents": "等待子代理",
    "enum.ConvStatus.waiting_user": "在等你",
    "enum.Decision.allow": "允许",
    "enum.Decision.deny": "拒绝",
    "enum.DecisionDone.allow": "批准",
    "enum.DecisionDone.deny": "拒绝",
    "enum.DegradeWhy.net_allowlist_unsupported": "它的沙箱只能整体开关网络",
    "enum.DegradeWhy.no_os_boundary": "这里没有沙箱，按规定退到每次询问",
    "enum.DegradeWhy.unknown": "已收紧",
    "enum.DelegateContext.fork": "带着这段对话",
    "enum.DelegateContext.handoff": "带着交接单",
    "enum.DelegateContext.none": "不带上下文",
    "enum.DelegateMode.background": "后台",
    "enum.DelegateMode.wait": "等它做完",
    "enum.DenialSource.executor": "该 agent 报告",
    "enum.DenialSource.os_log": "系统记录",
    "enum.DenialSource.output": "命令的输出",
    "enum.DenialSource.proxy": "出口代理",
    "enum.DenialSource.seccomp": "系统调用过滤",
    "enum.DenialSource.unknown": "其他",
    "enum.DenyCause.expired": "没人回答，按拒绝处理",
    "enum.DenyCause.hook": "钩子否决了",
    "enum.DenyCause.policy": "策略不允许",
    "enum.DenyCause.user": "你拒绝了",
    "enum.DeviceKind.cli": "命令行",
    "enum.DeviceKind.desktop": "桌面",
    "enum.DeviceKind.share": "只读分享",
    "enum.DeviceKind.web": "网页",
    "enum.DeviceState.active": "可用",
    "enum.DeviceState.expired": "已过期",
    "enum.DeviceState.revoked": "已吊销",
    "enum.DeviceTier.full": "全权",
    "enum.DeviceTier.read_only": "只读",
    "enum.DeviceTier.restricted": "受限",
    "enum.DisplayKind.delete": "删除",
    "enum.DisplayKind.edit": "编辑",
    "enum.DisplayKind.execute": "运行命令",
    "enum.DisplayKind.fetch": "抓取网页",
    "enum.DisplayKind.mcp": "MCP 工具",
    "enum.DisplayKind.move": "移动",
    "enum.DisplayKind.other": "其他",
    "enum.DisplayKind.plan": "计划",
    "enum.DisplayKind.question": "提问",
    "enum.DisplayKind.read": "读取",
    "enum.DisplayKind.search": "搜索",
    "enum.DisplayKind.task": "子任务",
    "enum.DisplayKind.unknown": "工具调用",
    "enum.Executor.acp": "ACP agent",
    "enum.Executor.claude_code": "Claude Code",
    "enum.Executor.codex": "Codex",
    "enum.Executor.kernel": "Kraka 自建内核",
    "enum.Executor.opencode": "OpenCode",
    "enum.Executor.pi": "Pi",
    "enum.ExtUnitWhy.unknown": "没有生效",
    "enum.FileChange.created": "新建",
    "enum.FileChange.deleted": "删除",
    "enum.FileChange.modified": "修改",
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
    "enum.FsScope.read_only": "只读",
    "enum.FsScope.unrestricted": "不受限",
    "enum.FsScope.workspace_write": "可写工作区",
    "enum.GrantScope.conversation": "这个对话",
    "enum.GrantScope.conversation_tree": "这个对话（含它的子代理）",
    "enum.GrantScope.global": "所有地方",
    "enum.GrantScope.once": "仅此一次",
    "enum.GrantScope.project": "这个项目",
    "enum.GrantScope.turn": "这一轮之内",
    "enum.GrantState.active": "有效",
    "enum.GrantState.consumed": "已用掉",
    "enum.GrantState.expired": "已过期",
    "enum.GrantState.revoked": "已撤销",
    "enum.GrantState.suspended": "在当前执行者上不生效",
    "enum.HandoffBlocked.blockers_unresolved": "有必须先处理的损失",
    "enum.HandoffBlocked.handoff_pending": "已有一次交接在等送达",
    "enum.HandoffBlocked.turn_active": "有轮次在跑",
    "enum.HandoffBlocked.unknown": "现在交不了",
    "enum.HandoffLoss.assurance_lower": "保证比之前弱（{d}）。",
    "enum.HandoffLoss.background_job": "{n} 个后台作业还在跑或状态不明，它管不了，你可以管。",
    "enum.HandoffLoss.budget_trimmed": "为了装下，{n} 项被省略或缩短。",
    "enum.HandoffLoss.changed_files_unlisted": "{n} 个改过的文件没有逐个列名。",
    "enum.HandoffLoss.checkpoint_unavailable": "改动的文件清单算不出来。",
    "enum.HandoffLoss.ext_surfaces":
      "Kraka 用过的项目指令、技能、记忆与钩子 {n} 项不带过去（{d}）：它加载自己的一套，那些钩子的把关不再运行。",
    "enum.HandoffLoss.grant_below_assurance": "{n} 条长期授权在它的保证等级上不适用，会重新问你。",
    "enum.HandoffLoss.imported_history": "这段历史是从文件导入的，没有核实过。",
    "enum.HandoffLoss.input_attachment": "你此前附的 {n} 个图片或文件不带过去，也查不到。",
    "enum.HandoffLoss.long_text_truncated": "{n} 段长消息中间被缩短。",
    "enum.HandoffLoss.native_compaction":
      "之前的 agent 压缩过自己的上下文 {n} 次，它留下了什么不知道；Kraka 的记录是完整的。",
    "enum.HandoffLoss.native_hidden_state": "之前 {n} 个 agent 会话的内部上下文 Kraka 从没见过。",
    "enum.HandoffLoss.no_recall": "它查不到完整的记录，交接单就是全部。",
    "enum.HandoffLoss.policy_adjusted": "策略在它上面会自动收紧（{d}）。",
    "enum.HandoffLoss.reasoning_text": "之前各轮的 {n} 段可读推理不带过去。",
    "enum.HandoffLoss.redacted_content": "{n} 条已删除或已不可得的内容以占位显示。",
    "enum.HandoffLoss.signed_reasoning": "之前模型的 {n} 段加密或签名的推理只有它自己读得懂。",
    "enum.HandoffLoss.subagent_detail": "{n} 次子代理的运行只带任务与结果。",
    "enum.HandoffLoss.task_unavailable": "这里没有你说过的任务，它会先问你要做什么。",
    "enum.HandoffLoss.tool_call_structure": "{n} 个工具调用各缩成一行；参数与完整输出要靠它查。",
    "enum.HandoffLoss.unknown": "带不走的内容（{type}）",
    "enum.HandoffLoss.unresolved_call": "{n} 个调用结果不明，它们可能生效了也可能没有。",
    "enum.HandoffLoss.window_too_small": "交接单可能占去它上下文窗口的一大块。",
    "enum.HandoffMethod.kernel_segment": "交给了自建内核",
    "enum.HandoffMethod.native_inject": "写进了它的原生历史",
    "enum.HandoffMethod.prefixed_input": "随第一条输入一起送达",
    "enum.HandoffMode.delta": "只补缺席期间的",
    "enum.HandoffMode.full": "完整",
    "enum.HandoffState.cancelled": "已撤销",
    "enum.HandoffState.committed": "已提交，等送达",
    "enum.HandoffState.delivered": "已送达",
    "enum.HandoffState.failed": "没有送达",
    "enum.HandoffTier.large": "大档（至多 24,000 token）",
    "enum.HandoffTier.medium": "中档（约 8,000 token）",
    "enum.HandoffTier.small": "小档（约 3,000 token）",
    "enum.HookEffect.blocked": "拦下了",
    "enum.HookEffect.context": "加了内容",
    "enum.HookEffect.error": "出错",
    "enum.HookEffect.none": "无影响",
    "enum.InterjectState.admitted": "已收到",
    "enum.InterjectState.converted": "已转成排队的输入",
    "enum.InterjectState.delivered": "已送达",
    "enum.InterjectState.seen": "已被看到",
    "enum.InterjectState.void": "没有送到",
    "enum.InterjectVoid.unknown": "没有送到",
    "enum.InterruptReason.daemon_restart": "Kraka 重启",
    "enum.InterruptReason.executor_exit": "执行者退出或失去响应",
    "enum.InterruptReason.handoff": "换执行者",
    "enum.InterruptReason.limit": "到了上限",
    "enum.InterruptReason.parent": "主对话要它停下",
    "enum.InterruptReason.shutdown": "Kraka 关闭",
    "enum.InterruptReason.sleep": "电脑睡眠",
    "enum.InterruptReason.upgrade": "Kraka 升级",
    "enum.InterruptReason.user": "你停下的",
    "enum.ItemKind.assistant_text": "回答",
    "enum.ItemKind.compaction": "压缩",
    "enum.ItemKind.context_note": "上下文注入",
    "enum.ItemKind.event": "事件",
    "enum.ItemKind.handoff": "交接",
    "enum.ItemKind.hook": "钩子",
    "enum.ItemKind.hosted_tool": "供应商执行的工具",
    "enum.ItemKind.interjection": "插话",
    "enum.ItemKind.notice": "系统说明",
    "enum.ItemKind.opaque": "不可读的内容",
    "enum.ItemKind.parking": "停靠点",
    "enum.ItemKind.plan": "计划",
    "enum.ItemKind.reasoning": "推理",
    "enum.ItemKind.rewind": "回退",
    "enum.ItemKind.tool": "工具调用",
    "enum.ItemKind.user_input": "输入",
    "enum.JobEndReason.daemon_restart": "随 Kraka 重启结束",
    "enum.JobEndReason.exit": "已退出",
    "enum.JobEndReason.limit": "到了上限",
    "enum.JobEndReason.stopped": "已停止",
    "enum.JobEndReason.unknown": "不知道怎样结束的",
    "enum.KeyProtection.file": "文件",
    "enum.KeyProtection.hardware": "硬件保护",
    "enum.KeyProtection.os_keystore": "系统密钥库",
    "enum.KeyProtection.webcrypto": "浏览器的不可导出密钥",
    "enum.LeftReason.after": "之后别人又改过",
    "enum.LeftReason.before": "这条对话动手之前就有没提交的改动",
    "enum.LeftReason.mixed": "分不清是谁改的",
    "enum.LossLevel.blocker": "要你先决定",
    "enum.LossLevel.info": "不影响接着干活",
    "enum.LossLevel.notice": "带过去的是简化的形式",
    "enum.LossLevel.warning": "会带来不同",
    "enum.NetMode.allowlist": "只连允许的主机",
    "enum.NetMode.off": "不能联网",
    "enum.NetMode.open": "不受限",
    "enum.PermissionMode.ask": "每次询问",
    "enum.PermissionMode.edits": "改文件不再询问",
    "enum.PermissionMode.open": "完全放开",
    "enum.PlanAction.create": "重新建出",
    "enum.PlanAction.delete": "删除",
    "enum.PlanAction.restore": "改回",
    "enum.PlanStatus.completed": "已完成",
    "enum.PlanStatus.in_progress": "进行中",
    "enum.PlanStatus.pending": "待做",
    "enum.PolicyPreset.ask": "每次询问",
    "enum.PolicyPreset.full_access": "完全放开",
    "enum.PolicyPreset.unattended": "无人值守",
    "enum.PolicyPreset.workspace_auto": "工作区内自动",
    "enum.PolicySource.conversation": "本对话设的",
    "enum.PolicySource.default": "缺省",
    "enum.PolicySource.global": "全局设的",
    "enum.PolicySource.project": "项目设的",
    "enum.ProviderErrClass.auth_expired": "登录过期",
    "enum.ProviderErrClass.auth_invalid": "凭据无效",
    "enum.ProviderErrClass.content_filtered": "内容被过滤",
    "enum.ProviderErrClass.context_overflow": "超出上下文",
    "enum.ProviderErrClass.invalid_request": "请求被拒",
    "enum.ProviderErrClass.model_not_found": "没有这个模型",
    "enum.ProviderErrClass.network": "网络问题",
    "enum.ProviderErrClass.overloaded": "对方过载",
    "enum.ProviderErrClass.payload_too_large": "请求太大",
    "enum.ProviderErrClass.policy_denied": "被供应商的策略拒绝",
    "enum.ProviderErrClass.protocol": "响应格式不对",
    "enum.ProviderErrClass.quota": "额度用尽",
    "enum.ProviderErrClass.rate_limit": "限流",
    "enum.ProviderErrClass.replay_rejected": "历史内容被拒",
    "enum.ProviderErrClass.server_error": "对方出错",
    "enum.ProviderErrClass.timeout": "超时",
    "enum.ProviderErrClass.unknown": "出错",
    "enum.QuestionInvalid.no_free_text": "这一问不能填文字",
    "enum.QuestionInvalid.no_options": "这一问没有选项",
    "enum.QuestionInvalid.not_multi": "这一问只能选一项",
    "enum.QuestionInvalid.unknown_id": "没有这一问",
    "enum.QuestionInvalid.unknown_option": "没有这个选项",
    "enum.ReasoningForm.full": "推理",
    "enum.ReasoningForm.none": "推理未提供",
    "enum.ReasoningForm.summary": "推理摘要",
    "enum.ReasoningForm.unknown": "推理",
    "enum.ReplyStatus.completed": "做完了",
    "enum.ReplyStatus.failed": "失败",
    "enum.ReplyStatus.interrupted": "被打断",
    "enum.ReplyStatus.not_started": "没有开始",
    "enum.RollbackState.applying": "正在回退",
    "enum.RollbackState.done": "已完成",
    "enum.RollbackState.done_with_conflicts": "完成，有冲突待处理",
    "enum.RollbackState.failed": "失败",
    "enum.RollbackState.planned": "已计划",
    "enum.RollbackState.safeguarded": "已做保底备份",
    "enum.RollbackState.undone": "已撤销",
    "enum.SecRuleGroup.api_key": "API 密钥",
    "enum.SecRuleGroup.auth_header": "认证头里的值",
    "enum.SecRuleGroup.cloud": "云服务或加密密钥",
    "enum.SecRuleGroup.code_host": "代码托管或包仓库的令牌",
    "enum.SecRuleGroup.config_value": "疑似口令或密钥的配置项",
    "enum.SecRuleGroup.jwt": "登录令牌（JWT）",
    "enum.SecRuleGroup.kraka_link": "Kraka 的配对或分享链接",
    "enum.SecRuleGroup.messaging": "消息服务的令牌",
    "enum.SecRuleGroup.private_key": "私钥",
    "enum.SecRuleGroup.url_credential": "地址里带的凭据",
    "enum.SettleItem.checkpoint": "检查点",
    "enum.SettleItem.search_index": "搜索索引",
    "enum.SettleItem.title": "标题",
    "enum.SettleItem.usage": "用量",
    "enum.SettleState.done": "完成",
    "enum.SettleState.failed": "失败",
    "enum.SettleState.pending": "进行中",
    "enum.SettleState.unavailable": "不可用",
    "enum.StopEvidence.confirmed": "已确认停下",
    "enum.StopEvidence.killed": "已强制结束",
    "enum.StopEvidence.process_gone": "进程已经不在",
    "enum.StopEvidence.unconfirmed_timeout": "未能确认停止",
    "enum.SwitchLoss.unknown": "带不走的内容",
    "enum.SwitchRefusal.inputTooLarge": "对话太长，它装不下",
    "enum.SwitchRefusal.invalidState": "现在切换不了",
    "enum.SwitchRefusal.sourceUnavailable": "当前会话读不出来",
    "enum.SwitchRefusal.targetUnavailable": "这个执行者现在用不了",
    "enum.SwitchRefusal.unsupported": "它不支持这样切换",
    "enum.TimerState.cancelled": "被取消（对话回退到了它之前）",
    "enum.TimerState.daemon_restart": "随重启结束，没有响",
    "enum.TimerState.due": "到点了",
    "enum.TimerState.pending": "等着到点",
    "enum.TlsTermination.daemon": "Kraka 自己",
    "enum.TlsTermination.own_device": "你自己的设备",
    "enum.TlsTermination.third_party": "第三方",
    "enum.ToolMode.code_only": "只用脚本",
    "enum.ToolMode.direct": "直接调用",
    "enum.ToolMode.mixed": "直接调用加脚本",
    "enum.ToolName.apply_patch": "打补丁",
    "enum.ToolName.ask_user": "向你提问",
    "enum.ToolName.call": "调用工具",
    "enum.ToolName.checkpoint_diff": "看检查点的差异",
    "enum.ToolName.code": "运行脚本",
    "enum.ToolName.conversation_create": "新建对话",
    "enum.ToolName.conversation_list": "列出对话",
    "enum.ToolName.conversation_send": "对别的对话说",
    "enum.ToolName.delegate": "委派",
    "enum.ToolName.edit_file": "编辑文件",
    "enum.ToolName.history_search": "查历史",
    "enum.ToolName.job_stop": "停止作业",
    "enum.ToolName.read_file": "读文件",
    "enum.ToolName.send_message": "对子代理说",
    "enum.ToolName.shell": "运行命令",
    "enum.ToolName.skill": "加载技能",
    "enum.ToolName.stop_agent": "叫停子代理",
    "enum.ToolName.tool_search": "查找工具",
    "enum.ToolName.unknown": "工具",
    "enum.ToolName.wake": "设定时",
    "enum.ToolName.web_fetch": "抓取网页",
    "enum.ToolName.web_search": "网页搜索",
    "enum.ToolName.write_file": "写文件",
    "enum.ToolState.awaiting_approval": "在等批准",
    "enum.ToolState.called": "准备执行",
    "enum.ToolState.composing": "正在写参数",
    "enum.ToolState.ended": "已结束",
    "enum.ToolState.incomplete": "没有写完",
    "enum.ToolState.malformed": "参数拼不成",
    "enum.ToolState.partial": "半个调用",
    "enum.ToolState.running": "在跑",
    "enum.ToolStatus.cancelled": "已取消",
    "enum.ToolStatus.denied": "被拒绝",
    "enum.ToolStatus.error": "出错",
    "enum.ToolStatus.interrupted": "被打断",
    "enum.ToolStatus.ok": "成功",
    "enum.ToolStatus.timeout": "超时",
    "enum.TurnMode.normal": "普通",
    "enum.TurnMode.plan": "计划模式",
    "enum.TurnOutcome.completed": "已完成",
    "enum.TurnOutcome.failed": "失败",
    "enum.TurnOutcome.interrupted": "被打断",
    "enum.TurnOutcome.withdrawn": "已撤回",
    "enum.TurnState.awaiting_recovery": "等待恢复",
    "enum.TurnState.ended": "已结束",
    "enum.TurnState.queued": "排队中",
    "enum.TurnState.running": "在跑",
    "enum.TurnState.stopping": "正在停止",
    "enum.TurnSubstate.compacting": "正在压缩上下文",
    "enum.TurnSubstate.idle_agent": "它暂时没有在做事",
    "enum.TurnSubstate.running_tool": "在跑工具",
    "enum.TurnSubstate.streaming": "正在输出",
    "enum.TurnSubstate.waiting_approval": "在等你批准",
    "enum.TurnSubstate.waiting_checkpoint": "在等上一轮的检查点",
    "enum.TurnSubstate.waiting_model": "在等模型",
    "enum.TurnSubstate.waiting_question": "在等你回答",
    "enum.UncoveredWhy.denied": "在拒读清单里",
    "enum.UncoveredWhy.expect_unknown": "不知道它应该是什么样",
    "enum.UncoveredWhy.outside_root": "在工作区之外",
    "enum.UncoveredWhy.preimage_missing": "原来的内容没有存下",
    "enum.UncoveredWhy.skipped_large": "文件太大，没有备份",
    "enum.UncoveredWhy.unknown": "做不了",
    "enum.Ungated.background_tasks": "它的后台任务",
    "enum.Ungated.extensions": "它的扩展",
    "enum.Ungated.hooks": "它的钩子",
    "enum.Ungated.mcp_servers": "它自己配置的 MCP server",
    "enum.Ungated.other": "其他入口",
    "enum.Ungated.own_rules": "它自己的权限规则放行的调用（不来问 Kraka）",
    "enum.Ungated.plugins": "它的插件",
    "enum.Ungated.subagents": "它自己的子代理",
    "enum.UpdateSide.client": "这个客户端",
    "enum.UpdateSide.daemon": "Kraka 后台服务",
    "enum.UpgradeState.committed": "升级完成",
    "enum.UpgradeState.draining": "等手上的工作停下",
    "enum.UpgradeState.none": "没有待升级的版本",
    "enum.UpgradeState.probation": "新版本试运行中",
    "enum.UpgradeState.rolled_back": "已回到上一版",
    "enum.UpgradeState.staged": "新版本已准备好",
    "enum.UpgradeState.switching": "正在切换",
    "enum.VoidReason.unknown": "已作废",
    "enum.WaitEnd.cancelled": "已取消",
    "enum.WaitEnd.expired": "已过期",
    "enum.WaitEnd.resolved": "已回答",
    "enum.WaitEnd.voided": "已作废",
    "enum.WorkspaceTrust.changed": "配置变了，要重新确认",
    "enum.WorkspaceTrust.trusted": "已信任",
    "enum.WorkspaceTrust.untrusted": "未受信",
    "enum.WorktreeState.cleaned": "已清掉",
    "enum.WorktreeState.ready": "就绪",
    "err.adapter.acp.refused": "这个 ACP agent 拒绝了这次请求，可以改写之后再试。",
    "err.adapter.acp.turn_failed": "这个 ACP agent 报告这一轮出错了。",
    "err.adapter.acp.turn_limit":
      "这个 ACP agent 到了它自己的上限（输出长度或请求次数），停下了；可以让它继续。",
    "err.adapter.answer_failed": "回答没能送给 {executor}；它收到没有不明。",
    "err.adapter.claude_code.account_blocked": "Claude Code 的账号现在不能用。",
    "err.adapter.claude_code.cli_too_old": "Claude Code 的版本太旧，请升级它。",
    "err.adapter.claude_code.context_overflow":
      "Claude Code 的上下文放不下了；压缩或回退之后再试。",
    "err.adapter.claude_code.control_rejected": "Claude Code 拒绝了一条控制请求。",
    "err.adapter.claude_code.turn_failed": "Claude Code 报告这一轮以错误结束。",
    "err.adapter.claude_code.usage_limit": "Claude Code 的额度或速率限制已用尽{resets_text}。",
    "err.adapter.codex.blocked_by_provider": "模型供应方的策略拦下了这一轮。",
    "err.adapter.codex.context_overflow": "Codex 的上下文放不下了；压缩或回退之后再试。",
    "err.adapter.codex.model_unavailable": "Codex 所选的模型不存在或此刻不可用，请换一个模型。",
    "err.adapter.codex.turn_failed": "Codex 报告这一轮以错误结束。",
    "err.adapter.codex.usage_limit": "Codex 的用量、速率或会话预算已用尽。",
    "err.adapter.compact_failed": "{executor} 报告压缩没有成功。",
    "err.adapter.fork_failed": "{executor} 的会话没能分叉。",
    "err.adapter.frame_oversize": "{executor} 发来的一段数据太大。",
    "err.adapter.handshake_failed": "与 {executor} 的握手没有成功，或它拒绝了一项必需的设置。",
    "err.adapter.handshake_timeout": "等 {executor} 进入会话超时了。",
    "err.adapter.inject_failed": "没能把历史交给 {executor}。",
    "err.adapter.native_aborted": "{executor} 报告它的这一轮被中断了，而 Kraka 没有要求停止。",
    "err.adapter.native_session_busy":
      "这个 {executor} 会话正被另一个 {executor} 进程使用（可能是你自己开着的那个）。",
    "err.adapter.native_session_missing": "{executor} 原来的会话不在了或读不了。",
    "err.adapter.not_installed": "找不到 {executor} 的可执行文件，请先安装它。",
    "err.adapter.not_logged_in": "{executor} 报告还没有登录，请在它那里登录。",
    "err.adapter.not_runnable": "{executor} 起不来，或在连上之前就退出了。",
    "err.adapter.opencode.execution_failed": "OpenCode 报告这次执行以错误结束。",
    "err.adapter.opencode.execution_lost": "OpenCode 没有报告结束，而它已经不在跑了。",
    "err.adapter.opencode.provider_limit": "OpenCode 的模型供应商在限流或额度用尽。",
    "err.adapter.opencode.rules_rejected": "给 OpenCode 的规则没有被接受，或读回与下发的不一致。",
    "err.adapter.opencode.rules_rejected/mismatch": "OpenCode 读回的规则与下发的不一致。",
    "err.adapter.panicked": "驱动 {executor} 的部分出错崩溃，这一轮已结束（Kraka 的缺陷）。",
    "err.adapter.pi.gate_bypassed":
      "Pi 里有一个工具调用没有经过 Kraka 的审批就执行了，Pi 已被结束。",
    "err.adapter.pi.gate_unavailable":
      'Kraka 的审批扩展在这个 Pi 上装不上，而这个对话的策略要求询问。请升级 Pi，或为这个对话选"完全放开"。',
    "err.adapter.pi.gate_unavailable/load": "Kraka 的审批扩展在这个版本的 Pi 上装不上。",
    "err.adapter.pi.turn_failed": "Pi 报告这次运行以错误结束。",
    "err.adapter.probe_failed": "检查 {executor} 时出错。",
    "err.adapter.protocol_violation": "{executor} 发来的数据不合它自己的协议，无法继续。",
    "err.adapter.request_gone": "{executor} 已经不在等这个回答了。",
    "err.adapter.rewind_failed": "{executor} 的会话没能回退。",
    "err.adapter.self_start":
      "{executor} 在接回会话之后自己开工了，没能及时停下，已被结束；你的输入没有发出，可以再试。",
    "err.adapter.submit_rejected": "{executor} 明确拒绝了这条输入。",
    "err.adapter.submit_timeout": "输入发给 {executor} 之后没有等到确认；它收到没有不明。",
    "err.adapter.submit_unknown": "输入发出之后连接断了，不知道 {executor} 收到没有。",
    "err.adapter.transport_closed": "与 {executor} 的连接已断。",
    "err.adapter.unsupported": "内部调用了不支持的操作（Kraka 的缺陷）。",
    "err.adapter.version_unreadable": "读不出 {executor} 的版本。",
    "err.adapter.wrong_phase": "内部调用的时机不对（Kraka 的缺陷）。",
    "err.approval.already_resolved": "这条审批已被{by_device}{decision_text}。",
    "err.approval.not_found": "没有这条审批。",
    "err.approval.scope_exceeds_max": '这条请求最多只能记住到"{max_scope_text}"。',
    "err.auth.daemon_identity_mismatch":
      "这个环境的 Kraka 后台身份变了（记下的是 {expected_prefix}，现在是 {got_prefix}），没有连接。核实无误之后再信任新身份。",
    "err.auth.daemon_proof_invalid": "连上的服务没能证明它就是 Kraka 后台，已断开。",
    "err.auth.device_expired": "这台设备（或这个分享链接）已过期。",
    "err.auth.device_revoked": "这台设备已被吊销。要继续用，请重新配对。",
    "err.auth.local_only": "这件事只能在运行 Kraka 的那台电脑上做。",
    "err.auth.peer_rejected": "连接被拒绝。",
    "err.auth.proof_invalid":
      "Kraka 没有接受这台设备的证明。本机的设备遇到这种情况是个缺陷，请报告它，不要重新登记；从别处配对来的设备需要重新配对。",
    "err.auth.register_not_allowed": "这台设备不能自动登记，请走配对。",
    "err.auth.required": "连接还没有完成验证。",
    "err.auth.restricted_constraint": "受限权限的设备不能做这件事。",
    "err.auth.restricted_constraint/approval_in_sandbox":
      "这条请求越出了沙箱或风险高，受限设备只能拒绝。要允许，请在完整权限的设备上回答。",
    "err.auth.restricted_constraint/conv_enforced":
      "这个对话的执行者没有可强制的沙箱，或用的是完全放开，受限设备不能驱动它。",
    "err.auth.restricted_constraint/executor_enforced":
      "所选的执行者没有可强制的沙箱，受限设备不能用它；受限设备也不能改策略。",
    "err.auth.restricted_constraint/worktree_clean":
      "这个 worktree 里有没提交的改动，受限设备不能删除它。",
    "err.auth.scope_denied": "这个分享只能看它那一个对话。",
    "err.auth.throttled": "最近一小时里登记或配对的设备太多，请约 {retry_after_min} 分钟后再试。",
    "err.auth.tier_insufficient": "这台设备的权限不够做这件事。",
    "err.binding.already_open": "内部状态不一致（Kraka 的缺陷）。",
    "err.binding.executor_disabled": "这个执行者已关闭。",
    "err.binding.executor_unavailable": "这个执行者此刻打不开。",
    "err.binding.executor_unavailable/disabled": "这个执行者在设置里被停用了。",
    "err.binding.executor_unavailable/not_installed": "这个执行者没有安装。",
    "err.binding.executor_unavailable/not_logged_in": "这个执行者还没有登录。",
    "err.binding.executor_unavailable/probe_failed": "这个执行者的检查没有通过。",
    "err.binding.handoff_required": "换执行者没有经过交接（Kraka 的缺陷）。",
    "err.binding.native_session_in_use": "这个原生会话已被另一个对话使用。",
    "err.binding.not_open": "这个对话现在没有执行者承接；请换一个执行者。",
    "err.binding.unresponsive":
      "这个执行者上一个进程还没结束，暂时起不了新的；稍后再试或换一个执行者。",
    "err.binding.unsupported": "这个执行者做不到这件事。",
    "err.binding.unsupported/context_authority":
      "外部 agent 的上下文在它自己手里，Kraka 不能替它换模型。",
    "err.binding.unsupported/image_input": "这个执行者（或模型）不收图片。",
    "err.binding.unsupported/manual_compact": "这个执行者不支持手动压缩。",
    "err.binding.unsupported/native_rewind":
      "这个 agent 的会话回退不了，重试与编辑在它上面做不到；可以回退对话之后再发。",
    "err.binding.unsupported/plan_mode": "这个执行者不支持计划模式。",
    "err.binding.unsupported/step_addressing": "外部 agent 没有可查看的模型步。",
    "err.binding.untrusted_workspace":
      "这个工作区还没被信任（或配置变了），这个执行者不能在这里启动。请先确认信任，或换一个执行者。",
    "err.binding.version_blocked": "这个版本的执行者被 Kraka 标为不支持，请换一个版本。",
    "err.checkpoint.not_found": "没有这个检查点，或那一轮没有检查点。",
    "err.checkpoint.path_not_covered": "这个路径不在检查点里。",
    "err.checkpoint.pending": "上一轮的检查点还在拍，稍后再试。",
    "err.checkpoint.unavailable": "这个检查点不可用（没拍完、已放弃、已过期，或数据重置过）。",
    "err.code.deadlock": "脚本在等一个不会有结果的 promise，被停下了。之前的调用已经生效。",
    "err.code.engine_changed": "Kraka 升级换了脚本引擎，上一段脚本不能接着跑。",
    "err.code.fuel_exhausted": "脚本用完了计算的额度，被停下了。之前的调用已经生效。",
    "err.code.memory_exceeded": "脚本超出了内存上限，被停下了。之前的调用已经生效。",
    "err.code.nested_limit": "脚本发出的调用到了上限，被停下了。之前的调用已经生效。",
    "err.code.not_resumable": "那段脚本不能接着跑。",
    "err.code.not_resumable/gone": "那段脚本的记录已不完整（部分内容被清理或删除），不能接着跑。",
    "err.code.not_resumable/not_found": "这个对话里没有那段可以接着跑的脚本。",
    "err.code.not_resumable/not_interrupted": "那段脚本没有被打断，没有可接着跑的。",
    "err.code.not_resumable/other_binding": "那段脚本是在换执行者或模型之前跑的，不能接着跑。",
    "err.code.not_resumable/resumed": "那段脚本已经被接着跑过一次；要接，接最新的那一段。",
    "err.code.replay_diverged":
      "接着跑时脚本发出的调用与上次记下的对不上，这个调用及之后的都没有执行。",
    "err.code.source_too_large": "脚本太长，超过了上限，没有运行。",
    "err.code.syntax_error": "脚本有语法错误，没有运行。",
    "err.code.threw": "脚本因为一个没有接住的错误而停止。之前的调用已经生效。",
    "err.command.not_found": "没有这个命令。",
    "err.context.summary_invalid": "压缩没有产出摘要，这一轮已结束，压缩没有发生。",
    "err.context.window_exceeded":
      "下一个请求放不进模型的上下文，压缩也帮不上。可以手动压缩、回退或分叉到更早的地方、换窗口更大的模型，或缩短这条输入。",
    "err.conv.export_unsupported": "这个对话此刻导不出来。",
    "err.conv.export_unsupported/busy": "这个对话正忙，稍后会自动再试导出。",
    "err.conv.file_unreadable": "读不了这个路径。",
    "err.conv.file_unwritable": "写不了这个路径。",
    "err.conv.file_unwritable/exists": "目标已经存在，没有覆盖。",
    "err.conv.fork_target_invalid": "不能从这里分叉。",
    "err.conv.fork_target_invalid/not_ended": "这一轮还没结束，不能从它分叉。",
    "err.conv.fork_target_invalid/withdrawn": "这一轮已撤回，不能从它分叉。",
    "err.conv.import_conflict": "文件里的历史与这里已有的对不上。",
    "err.conv.import_exists": "文件里的对话在这里已经存在或存在过，不能再导入。",
    "err.conv.import_invalid": "这个文件没有通过校验，不能导入。",
    "err.conv.import_too_large": "文件超过了导入的上限。",
    "err.conv.import_unsupported": "这个版本的 Kraka 不能导入这个文件。",
    "err.conv.imported_readonly": "这是导入的归档，只能看、搜、分叉、再导出或删除。",
    "err.conv.jobs_running": "这条对话或跟着它走的子代理还有作业在跑，先停下再搬。",
    "err.conv.meta_invalid": "对话的这一项不能这样设。",
    "err.conv.not_found": "这个对话不存在或已删除。",
    "err.conv.not_relocatable": "子代理的对话与导入的归档不能搬。",
    "err.conv.readonly": "这个对话只能看，不能再继续。",
    "err.conv.readonly/damaged":
      "这个对话的记录没有通过完整性校验，只能看。可以用 krakad --repair 修复。",
    "err.conv.readonly/frozen": "这个对话含本版本读不了的数据，只能看。请升级 Kraka。",
    "err.conv.redact_target_invalid": "这条内容不能这样删除，或一次选得太多。",
    "err.conv.ref_invalid": "引用的位置不存在。",
    "err.conv.relocate_incomplete":
      "新的 worktree 已经建好，但对话还没搬过去{cause_text}。重发会接着做，也可以撤销带过去的改动。",
    "err.conv.relocate_same": "对话已经在这个工作区里了。",
    "err.conv.relocation_boundary":
      "这一轮在对话最近一次搬之前，回退、重试、编辑并重发都到不了。请从那一轮分叉。",
    "err.conv.retained": "这个对话已删除，内容只因分叉还在引用而保留。",
    "err.conv.rewind_target_invalid": "不能回退到这一轮。",
    "err.conv.rewind_target_invalid/already_rewound": "这一轮已经被回退过。",
    "err.conv.rewind_target_invalid/not_ended": "这一轮还没结束，不能回退到它之前。",
    "err.conv.rewind_target_invalid/not_started": "这一轮还没开始，撤回它即可。",
    "err.conv.rewind_target_invalid/withdrawn": "这一轮已撤回。",
    "err.conv.rollback_pending": "文件回退还在进行，对话回退在等它完成。",
    "err.conv.turn_active": "这个对话（或它的子代理）还有轮次在跑或在排队，请先停下或等它结束。",
    "err.conversation.broader_policy":
      "目标对话的策略比这个对话的宽，代理不能读它，也不能向它提交输入。",
    "err.conversation.not_found": "这个项目里没有这个顶层对话。",
    "err.conversation.not_root": "子代理的对话不能操作顶层对话。",
    "err.cred.endpoint_invalid": "这份凭据要绑定的主机该填没填，或不该填却填了。",
    "err.cred.login_failed": "登录没有成功，请重新开始。",
    "err.cred.login_failed/access_denied": "你在供应商那里没有同意授权。",
    "err.cred.login_failed/client_mismatch": "这次登录与原来的登记对不上，没有采用。",
    "err.cred.login_failed/plan_usage_not_granted":
      "没有拿到使用你套餐的许可。可以重新登录并同意，或改用 API key。",
    "err.cred.login_failed/provider_error": "供应商那边出错了。",
    "err.cred.login_failed/registration_incomplete":
      "登记没有完成：请把浏览器地址栏里的整个地址粘贴过来。",
    "err.cred.login_failed/state_mismatch": "登录的回调对不上这次登录，没有采用。",
    "err.cred.login_not_open": "这次登录已经结束或过期了，请重新开始。",
    "err.cred.login_pending": "还在等授权完成。",
    "err.cred.login_unsupported": "这个供应商没有这种登录方式。",
    "err.cred.needs_login": "这份凭据现在用不了，需要重新登录。",
    "err.cred.needs_login/client_invalid": "这次登录的应用登记失效了，需要重新登录。",
    "err.cred.needs_login/refresh_rejected": "供应商不再接受这次登录，需要重新登录。",
    "err.cred.needs_login/scope_lost": "登录的权限变了，需要重新登录。",
    "err.cred.needs_login/secret_missing":
      "这台机器上找不到它的密钥了，请移除后重新添加（订阅可以直接重新登录）。",
    "err.cred.needs_login/storage_retired": "它原先存放的位置不再安全，已清除，请重新添加。",
    "err.cred.not_found": "没有这份凭据。",
    "err.cred.provider_unknown": "不认识这个供应商，或它不支持 API key。",
    "err.cred.ref_not_allowed": "这里不能引用这份凭据。",
    "err.cred.refresh_failed": "刷新登录暂时没有成功，会自动再试。",
    "err.cred.secret_invalid": "密钥的格式不对。",
    "err.cred.store_failed": "存放密钥的地方现在打不开（钥匙串锁着，或文件读写不了）。",
    "err.daemon.bundle_invalid": "随客户端附带的后台程序不能用，请重装客户端。",
    "err.daemon.busy": "Kraka 后台正忙（或数据目录正被使用）。",
    "err.daemon.current_missing":
      "Kraka 的数据目录不存在，或者装好的版本找不到了；命令行不会自己建。请先安装 Kraka，或者在那个数据目录上启动 Kraka 后台；也可以用 --home 或 KRAKA_HOME 指向一个已有的数据目录。",
    "err.daemon.diag_failed": "诊断包没有生成出来。",
    "err.daemon.diag_scrub_failed": "诊断包里有一个文件因为过滤不了没有放进去。",
    "err.daemon.elevated": "请以普通用户运行，Kraka 不以管理员身份安装。",
    "err.daemon.endpoint_untrusted":
      "Kraka 后台的本机连接点不安全（不属于你、是链接或权限太宽），没有连接。",
    "err.daemon.home_rejected": "数据目录的位置不被接受，请换一个位置。",
    "err.daemon.manager_unavailable": "此刻够不着系统的服务管理器。",
    "err.daemon.not_coming_up": "Kraka 后台起不来，修复一次之后仍然不行。",
    "err.daemon.not_running": "Kraka 后台没有在运行。",
    "err.daemon.profile_invalid": "这套数据的名字不合法、已存在或不存在。",
    "err.daemon.purge_failed": "清除数据没有做完。",
    "err.daemon.registration_denied": "后台服务的登记被系统或你挡住了，请按提示重新允许。",
    "err.daemon.stage_failed": "准备安装没有完成。",
    "err.daemon.stage_failed/lock_timeout": "另一次安装正在进行，稍后会自动再试。",
    "err.daemon.startup_file_invalid":
      "启动文件 daemon.toml 解析不了，Kraka 进入了安全模式。改正之后重启。",
    "err.daemon.unresponsive": "Kraka 后台没有响应。",
    "err.device.full_needs_local": "这台设备定为全权只能在运行 Kraka 的那台电脑上确认。",
    "err.device.key_store_busy": "另一个 Kraka 命令正占着设备登记，稍后再试。",
    "err.device.key_store_untrusted": "命令行没有使用存放设备钥匙的目录：其中有不能信任的内容。",
    "err.device.key_store_untrusted/link":
      "{path} 是一个链接，命令行没有把它当作存放设备钥匙的目录。请把 KRAKA_CLI_STATE 设成一个真正的目录。",
    "err.device.key_store_untrusted/lookup_failed":
      "命令行无法确认可以写入 {path} 的组是否只有你一个人，所以没有在那里存放设备钥匙。请运行 `chmod g-w,o-w {path}`，或者把 KRAKA_CLI_STATE 设到别处。",
    "err.device.key_store_untrusted/not_a_dir":
      "{path} 不是目录，命令行无法在那里存放设备钥匙。请把 KRAKA_CLI_STATE 设成一个目录。",
    "err.device.key_store_untrusted/not_owned":
      "{path} 属于另一个用户，对方可以改动通往设备钥匙的路径，所以命令行没有在那里存放设备钥匙。请把 KRAKA_CLI_STATE 设成你自己的目录。",
    "err.device.key_store_untrusted/writable_by_others":
      "{path} 可以被另一个用户改动，所以命令行没有在那里存放设备钥匙。请运行 `chmod g-w,o-w {path}`，或者把 KRAKA_CLI_STATE 设到别处。",
    "err.device.not_active": "这台设备不存在、已吊销或已过期。",
    "err.device.share_tier_fixed": "分享设备的权限不能改；要给对方更多，请走设备配对。",
    "err.exec.already_started": "已经启动过（内部）。",
    "err.exec.intent_mismatch": "执行与记下的意图不符（Kraka 的缺陷）。",
    "err.exec.job_limit": "这个对话的后台作业已到上限，没有启动。",
    "err.exec.job_not_found": "这个对话里没有这个作业。",
    "err.exec.job_not_running": "这个作业已经结束。",
    "err.exec.job_not_stoppable": "这个作业是观察到的，这个 agent 不提供停止它的办法。",
    "err.exec.job_output_unavailable": "这个作业没有可读的输出。",
    "err.exec.launcher_failed": "命令起不来（沙箱或进程隔离建不成）。",
    "err.exec.memory_limit": "命令用的内存超过上限，已被结束。",
    "err.exec.not_ended": "执行单元还在跑（内部）。",
    "err.exec.output_limit": "命令的输出超过上限，已被结束。",
    "err.exec.port_not_owned": "这个端口不是这个进程在听。",
    "err.exec.request_invalid": "执行请求不合要求（内部）。",
    "err.exec.spawner_unavailable": "现在起不了新的命令。",
    "err.exec.spawner_unavailable/unit_limit": "同时在跑的命令太多，等有命令结束再试。",
    "err.exec.stream_closed": "和这个进程的连接已经关闭。",
    "err.exec.ticket_expired": "执行的准备已过期（内部）。",
    "err.exec.too_many_units": "这一轮同时在跑的命令到了上限。",
    "err.exec.unit_not_found": "执行单元不存在（内部）。",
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
    "err.fs.busy": "文件被占用。",
    "err.fs.denied": "操作系统拒绝了：沙箱或文件权限不许。",
    "err.fs.helper_unavailable": "文件操作的辅助进程起不来，下次会再试。",
    "err.fs.io": "读写文件出错。",
    "err.fs.no_space": "磁盘空间或配额不足。",
    "err.fs.not_a_dir": "目标不是目录。",
    "err.fs.not_a_file": "目标不是普通文件。",
    "err.fs.not_found": "文件或它的目录不存在。",
    "err.fs.path_invalid": "路径不合规定。",
    "err.fs.pattern_invalid": "通配或正则写法不对。",
    "err.fs.protocol": "文件辅助进程的协议出错（Kraka 的缺陷）。",
    "err.fs.session_stale": "文件辅助进程重启过（内部）。",
    "err.fs.stale": "这个文件在别处被改过，请重读之后再改。",
    "err.fs.symlink_loop": "符号链接成环或层数过多。",
    "err.fs.timeout": "文件操作超时；写操作可能已经落了一部分。",
    "err.fs.too_large": "超过了这个操作的上限。",
    "err.generic.expired": "已经过期了。",
    "err.generic.final": "出了问题，这次没有做成。",
    "err.generic.retryable": "出了问题，正在重试。",
    "err.git.auth_required": "远端要凭据，而凭据助手给不出。",
    "err.git.branchExists": "已有同名分支",
    "err.git.branchUnavailable": "这个分支不可用，或已在别处检出",
    "err.git.branch_checked_out": "这个分支已被另一个 worktree 检出。",
    "err.git.branch_exists": "这个分支已存在。",
    "err.git.busy": "仓库正被另一个操作占用。",
    "err.git.detached_head": "现在不在任何分支上。",
    "err.git.dirty": "有未提交的改动挡着，请先提交或贮藏。",
    "err.git.failed": "git 操作失败。",
    "err.git.filter_required":
      "这些文件由内容过滤器（如 LFS）管着，Kraka 不运行过滤器，提交不了。请在终端里提交，或先暂存再提交已暂存的部分。",
    "err.git.identity_missing": "没有配置提交者的名字与邮箱。",
    "err.git.invalidRef": "这不是合法的分支名",
    "err.git.localChanges": "有未提交的改动，先提交或回退",
    "err.git.merge_target_missing": "要并回去的那个工作区已经不在了。",
    "err.git.no_operation": "没有进行中的合并或变基。",
    "err.git.notFastForward": "分支已分叉，不能快进",
    "err.git.not_a_managed_worktree": "这不是 Kraka 建的 worktree。",
    "err.git.not_a_repo": "这个工作区不是 git 仓库。",
    "err.git.not_installed": "这台机器上没有可用的 git（没装，或版本太旧）。",
    "err.git.nothing_to_commit": "没有可提交的改动。",
    "err.git.observationFailed": "读不到仓库状态",
    "err.git.operation_in_progress": "仓库里有没做完的合并或变基，请先做完或放弃。",
    "err.git.pr_exists": "这个分支已经有拉取请求。",
    "err.git.pr_failed": "创建拉取请求失败。",
    "err.git.pr_unsupported_host": "认不出远端是哪个代码托管平台。",
    "err.git.push_rejected": "远端拒绝了推送。",
    "err.git.ref_invalid": "分支名不合法。",
    "err.git.ref_not_found": "分支或引用不存在。",
    "err.git.remote_not_found": "没有这个远端。",
    "err.git.remote_unreachable": "连不上远端。",
    "err.git.repositoryUnavailable": "这个目录不是可用的 git 仓库",
    "err.git.timeout": "git 操作超时，已被结束；仓库可能停在中间状态，请看一眼。",
    "err.git.unsafe_config":
      "这个仓库的 git 配置指定了要运行的程序（{keys}），Kraka 不会代为运行，也不在它上面运行 git。请清掉这些配置项。",
    "err.git.upstreamUnavailable": "这个分支没有可拉取的上游",
    "err.git.workspace_busy": "工作区里有轮次在跑，请等它结束。",
    "err.git.worktree_limit": "这个项目里 Kraka 建的 worktree 已到上限，请移除不用的。",
    "err.git.worktree_root_unusable": "放 worktree 的目录不能用，请改设置 git.worktree_root。",
    "err.grant.invalid": "授权的内容不合规则（Kraka 的缺陷）。",
    "err.grant.not_active": "这条授权已经不起作用了（撤销过、过期了或用掉了）。",
    "err.grant.not_found": "没有这条授权。",
    "err.grant.not_grantable": "这类许可不能记住到这个范围。",
    "err.handoff.already_started": "新执行者已经开始工作，交接撤不回来了；可以再交接一次换回去。",
    "err.handoff.blocker_unresolved": "损失清单里有必须先处理的项。",
    "err.handoff.not_pending": "这次交接已经不在等送达。",
    "err.handoff.notes_too_large":
      "附言太长，装不进这一档（至多 {max} token 左右）；请缩短或选大一档。",
    "err.handoff.pending": "已有一次交接在等送达，请先撤销它或等它送达。",
    "err.handoff.preview_stale": "预览之后对话又有了变化，请重新预览。",
    "err.handoff.recall_denied": "查历史的连接被拒绝。",
    "err.handoff.recall_out_of_range": "要查的历史不在这个对话里。",
    "err.handoff.recall_quota_exceeded": "这一轮查历史的量已到上限。",
    "err.handoff.recall_unavailable": "现在没有轮次在跑，不能查历史。",
    "err.handoff.source_invalid": "这个对话还没有可交出的执行者。",
    "err.handoff.target_invalid": "不能交给这个目标。",
    "err.hook.turn_blocked": "一个钩子否决了这一轮（或它失败并配置为拦下）。",
    "err.import.item_not_applicable": "这一项不能导入（目标已经存在）。",
    "err.import.item_not_found": "要导入的一项已经不在了，请重新扫描。",
    "err.interject.no_running_turn": "现在没有在跑的轮次，这句话会作为新的输入发出。",
    "err.interject.turn_stopping": "这一轮正在停止，不再收插话；可以排到下一轮。",
    "err.interject.unsupported": "这个 agent 不支持插话。",
    "err.internal.commit_failed":
      "保存时 Kraka 内部出错了（缺陷），这次没有保存。可以导出诊断包报告问题{ref_text}。",
    "err.internal.error": "Kraka 内部出错了（缺陷）。可以导出诊断包报告问题{ref_text}。",
    "err.internal.unmapped_rule": "Kraka 内部出错了（缺陷）。可以导出诊断包报告问题{ref_text}。",
    "err.kernel.call_limit": "模型在一次回复里调用的工具超过了上限，超出的没有执行。",
    "err.kernel.contract_violation": "这一轮违反了执行规则而结束（Kraka 的缺陷）。",
    "err.kernel.no_progress":
      "模型连续几步都没有可用的产出，这一轮已结束。可以换个说法、换模型，或调大输出上限。",
    "err.kernel.output_blocked": "模型供应商的内容过滤截掉了输出，这一轮已结束。",
    "err.kernel.panicked": "这一轮的执行线程出错崩溃，已结束（Kraka 的缺陷）。",
    "err.kernel.port_timeout": "Kraka 内部的一次调用超时了。",
    "err.kernel.revoked": "这一轮已被撤销（内部）。",
    "err.log.blob_gone": "这段内容已被删除或清理，取不回来了。",
    "err.log.blob_missing": "引用的内容不在了，请重新上传。",
    "err.log.damaged": "这条记录没有通过完整性校验，只能看。可以用 krakad --repair 修复。",
    "err.log.draft_invalid": "Kraka 内部的写入格式不对（缺陷）。",
    "err.log.draining": "Kraka 正准备停止或升级，不再接受新的工作。",
    "err.log.fenced": "这个执行者已不再承接这个对话。",
    "err.log.file_busy": "这个文件正被占用，稍后再试。",
    "err.log.file_invalid": "这不是一个可读的 Kraka 对话文件，或它来自更新的版本。",
    "err.log.frozen": "这条记录含本版本读不了的数据，只能看。请升级 Kraka。",
    "err.log.idem_conflict": "同一条命令前后的内容不一致（客户端的缺陷）。",
    "err.log.intervened": "情况刚刚变了，请看过现状再操作。",
    "err.log.kind_gated": "这类记录要等数据升级完成之后才能写。",
    "err.log.not_found": "记录不存在。",
    "err.log.not_permitted": "Kraka 内部的一次写入被拒绝（缺陷）。",
    "err.log.registry_invalid": "Kraka 这个构建的内置表自检没过（构建的缺陷），已进入安全模式。",
    "err.log.removed": "这个对话已被删除。",
    "err.log.rule_violation": "这次写入不合规则。",
    "err.log.too_large": "内容超过了上限。",
    "err.log.unknown_kind": "这个版本认不出这种记录（缺陷）。",
    "err.log.unsupported": "这种存储不支持这个操作。",
    "err.mcp.auth_required": "这个 MCP server 要求登录（授权服务器：{issuer_host}）。",
    "err.mcp.auth_unsupported": "这个 server 的授权方式 Kraka 用不了。",
    "err.mcp.input_required": "这个工具要向你要额外的输入，Kraka 目前不支持，调用没有完成。",
    "err.mcp.login_not_applicable": "这个 server 不需要也不能登录。",
    "err.mcp.protocol": "MCP server 的应答不合协议。",
    "err.mcp.secret_in_config": "MCP server 的配置里有明文的秘密，请改成引用一份凭据。",
    "err.mcp.server_id_invalid": "这个名字不能用（不能以 kraka_ 开头，也不能有连续两个下划线）。",
    "err.mcp.server_not_found": "没有这个 MCP server。",
    "err.mcp.server_unavailable": "这个 MCP server 现在没有就绪。",
    "err.mcp.start_failed": "MCP server 起不来，或已退出。",
    "err.mcp.timeout": "MCP 调用超时；对方有没有执行不明。",
    "err.mcp.tool_not_found": "这个 MCP server 没有这个工具。",
    "err.mcp.transport": "MCP 的连接中途断了；对方有没有执行不明。",
    "err.mcp.url_not_allowed": "这个地址或认证设置不能用。",
    "err.memory.disabled": "这里不能写记忆（记忆被关闭、工作区未受信，或这是子代理的对话）。",
    "err.memory.invalid_name": "记忆的名字不合格式。",
    "err.memory.not_found": "没有这条记忆。",
    "err.memory.scope_full": "这个范围的记忆已满，请先删几条。",
    "err.memory.secret_detected": "内容里像有秘密，没有保存。",
    "err.memory.stale": "这条记忆刚被改过，请重读之后再改。",
    "err.memory.too_large": "这条记忆太长。",
    "err.net.blocked_address": "目标是本机、内网或元数据地址，不许访问。",
    "err.net.connect_failed": "连接或 TLS 失败。",
    "err.net.content_unsupported": "抓到的内容不是文本，没有交给模型。",
    "err.net.http_status": "对方返回了错误状态（HTTP {status}）。",
    "err.net.resolve_failed": "域名解析失败（{host}）。",
    "err.net.timeout": "抓取超时。",
    "err.net.url_invalid": "地址不合法，或不是 http、https。",
    "err.pack.fetch_failed": "没能取到数据包的更新，稍后会再试。",
    "err.pack.online_disabled": "在线更新数据包的功能关着。",
    "err.pack.rejected": "一个数据包被拒收了。",
    "err.pack.version_unavailable": "这台机器上没有这个版本的数据包。",
    "err.pair.claim_inconsistent": "对方的答复前后对不上，这次配对已放弃，请重新开始。",
    "err.pair.claim_refused": "配对没有成功。请在已配对的设备上重新生成配对码。",
    "err.pair.entrypoint_unavailable": "现在发起不了配对或分享：远程访问关着，或没有启用的入口。",
    "err.pair.expired": "这次配对已过期，请重新发起。",
    "err.pair.not_open": "这次配对已经结束或不存在。",
    "err.pair.too_many_open": "进行中的配对太多，请先取消几个或等它们过期。",
    "err.policy.preset_unavailable":
      "这个对话的策略在这个执行者上做不到，Kraka 不替你放宽。请为这个对话明确选一个可用的预设，或换一个执行者。",
    "err.port.already_allowed": "这个端口已经放行。",
    "err.port.connect_failed": "连不上这台机器上的这个端口。",
    "err.port.connect_failed/refused": "这个端口上没有程序在听（或被沙箱挡住了）。",
    "err.port.connect_failed/timeout": "连这个端口超时。",
    "err.port.not_allowed": "这个端口还没放行（或放行已失效）。",
    "err.port.reserved": "这是 Kraka 自己在用的端口，不能放行。",
    "err.port.stream_closed": "这条转发已经关闭。",
    "err.port.too_many_forwards": "转发数到了上限。",
    "err.project.in_use": "项目里还有对话，不能移除。",
    "err.project.not_active": "这个项目不存在或已移除。",
    "err.project.not_scratch": "只有临时项目能转成项目。",
    "err.project.round_running": "这个项目里还有对话在运行，请先停下。",
    "err.project.scratch_fixed": "临时项目不能重命名或移除。",
    "err.project.thread_count_changed": "对话数量有变化，请核对后重试。",
    "err.project.version_conflict": "项目在别处被更改了，请重试。",
    "err.proto.cmd_conflict": "这条命令的标识被另一条用过（客户端的缺陷），请重新操作。",
    "err.proto.cmd_outcome_unknown":
      "这次操作途中 Kraka 后台重启了，做到哪一步不明。Kraka 没有重做，请先看看现状再决定。",
    "err.proto.connection_lost":
      "回答到达之前连接就断了，所以不知道这件事做了没有。用同一个 --cmd-id 再运行这条命令，会得到它的第一个回答。",
    "err.proto.invalid_params": "请求的参数不对（{path}）。",
    "err.proto.invalid_params/too_large": "请求太大，超过了 Kraka 后台的上限，没有发出。",
    "err.proto.invalid_request": "请求的格式不对（客户端的缺陷）。",
    "err.proto.method_not_found": "这个版本的 Kraka 没有这项功能（{method}）。",
    "err.proto.overloaded": "Kraka 此刻太忙，没有接受这次请求。请稍后再试。",
    "err.proto.parse_error": "请求不是合法的 JSON（客户端的缺陷）。",
    "err.proto.rate_limited": "请求太快，稍后会自动再试。",
    "err.proto.state_invalid": "连接现在的状态下不能这样做。",
    "err.proto.stream_corrupt": "收到的数据不完整或被改动过，没有保存。",
    "err.proto.unavailable": "Kraka 后台此刻不做这件事。",
    "err.proto.unavailable/draining": "Kraka 正准备停止或升级，不再开始新的工作。",
    "err.proto.unavailable/recovering": "Kraka 后台正在启动后的检查，稍后再试。",
    "err.proto.unavailable/safe_mode": "Kraka 处于安全模式，只能看与导出诊断包。",
    "err.proto.unavailable/starting": "Kraka 后台正在启动，稍后再试。",
    "err.proto.unavailable/stopping": "Kraka 后台正在停止。",
    "err.proto.usage_invalid": "命令行不对（{arg}），所以什么都没有发出。",
    "err.proto.version_unsupported": "这个客户端与 Kraka 后台的版本不兼容，请升级{update_text}。",
    "err.provider.auth_invalid": "模型凭据无效、被吊销、没有权限，或需要重新登录。",
    "err.provider.blob_missing": "请求要用的一段内容读不到了。",
    "err.provider.content_filtered": "请求在产生任何输出之前被内容策略拦下。",
    "err.provider.context_overflow": "输入超出模型的上下文窗口，压缩之后仍然如此。",
    "err.provider.invalid_request":
      "模型供应商不接受这个请求（可能是能力数据过时，或 Kraka 的缺陷）。",
    "err.provider.model_not_found": "模型不存在，或这个账号用不了它。",
    "err.provider.network": "连不上模型供应商（网络问题）。",
    "err.provider.overloaded": "模型供应商过载，重试到上限仍然如此。",
    "err.provider.payload_too_large": "请求太大，压缩之后仍然如此。",
    "err.provider.policy_denied":
      "模型供应商按它的策略拒绝了（客户端、登录方式、地区或套餐）。Kraka 不会绕过它；可以改用 API key，或经该家的官方 agent。",
    "err.provider.protocol": "模型供应商的响应格式不对。",
    "err.provider.quota_exhausted": "余额、配额或套餐用量已用尽。",
    "err.provider.rate_limited": "模型供应商限流，重试到上限仍然如此。",
    "err.provider.replay_rejected": "模型供应商不接受历史里的一些内容；可以先压缩再试，或换模型。",
    "err.provider.request_invalid": "Kraka 组出的请求不合格式（Kraka 的缺陷）。",
    "err.provider.route_invalid": "模型的接入设置不对（供应商、端点、请求头或代理）。",
    "err.provider.rules_unsupported": "这个对话用的渲染规则已不受这个版本支持。请升级，或换模型。",
    "err.provider.server_error": "模型供应商出错。",
    "err.provider.switch_blocked":
      "换不过去：历史装不进新模型的窗口，或有带不走的内容。请先压缩再换。",
    "err.provider.switch_noop": "现在用的就是这个模型。",
    "err.provider.timeout": "模型供应商超时没有响应。",
    "err.provider.unsupported": "这个模型的接入方式没有这一轮要的能力。请换模型。",
    "err.question.already_answered": "这个提问已经有了结果。",
    "err.question.invalid_answer": "回答不合提问的要求，请看标出的几问。",
    "err.question.not_found": "没有这个提问。",
    "err.queue.changed": "队列已变化，请重试",
    "err.queue.mismatch": "队列刚刚变了，已按现在的次序重画。",
    "err.queue.not_held": "队列没有停住，不需要放行。",
    "err.quota.response_unrecognized":
      "额度接口的响应认不出来（对方可能改了接口），要等 Kraka 的新版本。",
    "err.range.1000": "客户端与 Kraka 之间的通信出了问题。",
    "err.range.1100": "这台设备的验证或权限有问题。",
    "err.range.1200": "同步内容时出了问题。",
    "err.range.2000": "保存记录时出了问题。",
    "err.range.2100": "Kraka 的存储出了问题。",
    "err.range.3000": "这个对话不能这样操作。",
    "err.range.3100": "这一轮或队列不能这样操作。",
    "err.range.3200": "执行者或交接出了问题。",
    "err.range.3300": "审批、授权或策略不允许这样做。",
    "err.range.4000": "Kraka 的执行出了问题。",
    "err.range.4100": "上下文出了问题。",
    "err.range.4200": "调用模型时出了问题。",
    "err.range.4400": "工具调用出了问题。",
    "err.range.4500": "MCP server 出了问题。",
    "err.range.4600": "子代理、钩子、技能、记忆或导入出了问题。",
    "err.range.5000": "沙箱或网络管控出了问题。",
    "err.range.5100": "命令或终端出了问题。",
    "err.range.5200": "项目、工作区、检查点或回退出了问题。",
    "err.range.5300": "git 或端口转发出了问题。",
    "err.range.5400": "读写文件出了问题。",
    "err.range.6000": "外部 agent 出了问题。",
    "err.range.6100": "外部 agent 出了问题。",
    "err.range.7000": "凭据或登录出了问题。",
    "err.range.7100": "用量或额度出了问题。",
    "err.range.8000": "远程访问、配对或设备出了问题。",
    "err.range.8100": "Kraka 后台、升级或数据包出了问题。",
    "err.range.8200": "设置出了问题。",
    "err.range.9000": "Kraka 内部出错了（缺陷）。",
    "err.remote.entrypoint_invalid": "这个入口的设置不成立。",
    "err.remote.entrypoint_invalid/lan_daemon": "局域网的入口必须由 Kraka 自己解开加密。",
    "err.remote.entrypoint_invalid/listen_conflict": "这个监听地址已被另一个入口（{with}）占着。",
    "err.remote.entrypoint_invalid/plain_needs_loopback": "不加密的监听只能在本机回环地址上。",
    "err.remote.entrypoint_invalid/tls_files_missing": "缺证书或私钥文件。",
    "err.remote.entrypoint_not_found": "没有这个入口。",
    "err.remote.entrypoint_url_in_use": "另一个入口已经用了这个地址。",
    "err.remote.env_unknown": '没有叫"{name}"的环境。',
    "err.remote.identity_unavailable": "Kraka 的身份密钥文件读写不了，后台起不来。",
    "err.remote.listen_failed":
      "这个入口的端口绑不上（可能被占用，或地址不是本机的）。Kraka 会自己再试。",
    "err.remote.needs_local": "改入口只能在运行 Kraka 的那台电脑上做。",
    "err.remote.push_disabled": "网页推送在设置里关着。",
    "err.remote.push_endpoint_invalid": "这个浏览器的推送地址不被接受。",
    "err.remote.push_unavailable": "推送暂时订阅不了，Kraka 会自己再试。",
    "err.remote.share_expiry_invalid": "分享的有效期不在允许的范围里。",
    "err.remote.share_not_found": "这个分享已经不在了。",
    "err.remote.tls_unavailable": "证书或私钥用不了，请换文件。",
    "err.remote.tls_unexpected_cert":
      "这个远程地址出示的证书与记下的不同，没有连接。核实之后才接受它。",
    "err.remote.tls_untrusted": "这个远程地址的证书不可信，没有连接。",
    "err.remote.tls_untrusted/expired": "这个远程地址的证书已过期，没有连接。",
    "err.remote.tls_untrusted/name": "证书上的名字与这个地址不符，没有连接。",
    "err.rollback.cancelled": "这次回退已取消。",
    "err.rollback.confirm_required": "整个工作区的回退要你明确确认。",
    "err.rollback.decision_invalid": "这种处理对这条路径不适用。",
    "err.rollback.hunk_invalid": "这个文件不能逐块处理。",
    "err.rollback.hunk_stale": "差异刚刚变了，已重新取。",
    "err.rollback.in_progress": "这个工作区有一次回退还没完成，请先接着做完或撤销它。",
    "err.rollback.item_already_decided": "这条路径已经有了别的处理。",
    "err.rollback.item_not_found": "这次回退里没有这条路径（{path}）。",
    "err.rollback.item_stale": "这个文件在你决定之后又变了，请重新看过再定。",
    "err.rollback.not_found": "没有这次回退。",
    "err.rollback.nothing_to_do": "没有要回退的改动。",
    "err.rollback.plan_stale": "预览之后工作区又变了，请重新预览。",
    "err.rollback.plan_too_large": "这次回退涉及的路径太多。请回到更近的一轮，或调大上限。",
    "err.rollback.safeguard_failed": "回退之前的保底备份拍不成，回退没有开始。",
    "err.rollback.state_invalid": "这次回退现在的状态下不能这样做。",
    "err.rollback.undo_unavailable": "这次回退撤销不了（保底备份已过期，或已经撤销过）。",
    "err.rollback.workspace_busy": "工作区里有轮次或作业在跑，请等它们结束或先停下。",
    "err.sandbox.backend_unsupported":
      "这个平台的沙箱表达不了这个设置，命令没有运行，也没有退到更弱的限制。",
    "err.sandbox.spec_too_large": "沙箱的设置太多（路径或授权太多），命令没有运行。",
    "err.sandbox.workspace_unresolved": "工作区的根目录不在了或解析不出，命令没有运行。",
    "err.setting.constraint_violated": "这样改会和别的设置冲突，请先改{keys_text}。",
    "err.setting.invalid_value": "这个值不合要求。",
    "err.setting.not_settable": "这个设置要在专门的地方改。",
    "err.setting.scope_not_allowed": "这个设置不能设在这个范围。",
    "err.setting.unknown_key": "没有这个设置（启动设置只能在 daemon.toml 里改）。",
    "err.skill.not_found": "没有可用的这个技能（不存在、被停用、工作区未受信，或不许模型调用）。",
    "err.skill.unavailable": "这个技能此刻读不了或已经变了。",
    "err.store.closed": "Kraka 此刻不接受写入（正在启动、停止，或只读）。",
    "err.store.corrupt": "数据库文件损坏。可以用 krakad --repair 修复。",
    "err.store.engine_unsupported": "内嵌的数据库版本不合要求（构建的缺陷）。",
    "err.store.format_too_new": "数据由更新版本的 Kraka 写入，请升级。",
    "err.store.format_too_old": "数据的格式太旧，要先用中间的版本升级一次。",
    "err.store.full": "磁盘空间不足，这次没有保存。腾出空间后可以再试。",
    "err.store.guard_violation": "存储拦下了一次不合规的写入（Kraka 的缺陷）。",
    "err.store.halted": "读写磁盘失败，Kraka 已停止写入并进入安全模式。排除故障后重启。",
    "err.store.invalid_data_dir": "这不是一个完整的 Kraka 数据目录。",
    "err.store.migration_failed": "数据升级的一步失败并已回滚，数据停在原来的格式。",
    "err.store.unsupported_filesystem":
      "数据目录所在的文件系统不受支持（例如网络盘），请换个位置。",
    "err.store.workspace_db_unavailable":
      "检查点的数据此刻不可用（正在重建），依赖它的操作请稍后再试。",
    "err.subagent.child_not_found": "没有这个名字的子代理（没建过，或已被回退脱开）。",
    "err.subagent.disabled": "委派已在设置里关闭。",
    "err.subagent.limit": "委派已到上限（同时在跑、这次请求的总数，或深度）。",
    "err.subagent.name_taken": "这个名字已经有一个子代理。",
    "err.subagent.no_capacity":
      "可用的执行名额都被等着回话的轮次占住，这个排队最久的子代理任务被撤回了。",
    "err.subagent.target_unavailable": "要委派的执行者或模型此刻不能用。",
    "err.subagent.tool_unavailable": "子代理的对话里不能用这个工具。",
    "err.subagent.worktree_unavailable": "给不出独立的工作副本。",
    "err.sync.not_subscribed": "同步的状态不一致，正在重新同步。",
    "err.sync.scope_invalid": "要看的内容不存在。",
    "err.sync.scope_unavailable": "这部分内容还在准备，稍后会自动再取。",
    "err.sync.too_large": "一次要取的内容太多（客户端的缺陷）。",
    "err.sync.too_many_subscriptions": "同时打开的对话太多，请关掉几个。",
    "err.term.generation_mismatch": "终端里的 shell 已经换过一代，这次输入没有送到。",
    "err.term.input_overflow": "终端待写的输入太多，稍后再试。",
    "err.term.limit": "终端数到了上限，请先关掉一个。",
    "err.term.not_found": "这个终端不存在或已关闭。",
    "err.term.spawn_failed": "打不开终端。",
    "err.timer.limit": "这个对话等着到点的定时已到上限，没有再设。",
    "err.timer.too_far": "定的时刻比允许的最远时间还晚，没有设。",
    "err.tool.denied": "这次调用被拒绝了。",
    "err.tool.input_invalid": "工具的参数不对。",
    "err.tool.match_failed": "要替换的原文没找到或不唯一，没有写。",
    "err.tool.no_change": "这次修改不会改变任何东西，没有执行。",
    "err.tool.not_nestable": "这个工具不能在脚本里调用，只能直接调用。",
    "err.tool.not_text": "这个文件不是文本。",
    "err.tool.patch_invalid": "补丁的格式不对，没有写。",
    "err.tool.patch_partial": "补丁只应用了一部分：有的文件已改，有一个失败，其余没动。",
    "err.tool.plan_timeout": "工具没能及时准备好，没有执行。",
    "err.tool.target_exists": "目标文件已经存在，没有写。",
    "err.tool.target_unseen": "这个文件还没被完整读过，为了不覆盖你没看到的内容，没有写。",
    "err.tool.unknown": "模型调用了一个不存在的工具。",
    "err.turn.already_ended": "这一轮已经结束。",
    "err.turn.already_stopping": "这一轮已经在停止。",
    "err.turn.continue_target_invalid": '这一轮不能"继续"。',
    "err.turn.input_invalid": "这条输入不合规定（空的，或含这个执行者不收的内容）。",
    "err.turn.input_invalid/too_large":
      "这条输入太大：记录下来要占 {bytes, bytes}，最多只能记录 {max_bytes, bytes}。请缩短它，或分成几条发送。",
    "err.turn.not_active": "这一轮还没开始或已经结束，不用停止。",
    "err.turn.not_found": "这个对话里没有这一轮。",
    "err.turn.not_queued": "这一轮已经开始，不能撤回了；可以停止它。",
    "err.turn.queue_full": "排队的输入已满（至多 {max} 条），请等一等或撤回几条。",
    "err.turn.subagent_restricted": "这件事不能在子代理的对话里做。",
    "err.upgrade.fetch_failed": "没能取到 Kraka 的更新，网络恢复后会再试。",
    "err.upgrade.fetch_failed/not_allowed":
      "更新的请求不合 Kraka 自己的出网规则，没有发出（这是 Kraka 的缺陷）。",
    "err.upgrade.in_progress": "升级已经在切换了，稍后再试。",
    "err.upgrade.incompatible": "那个版本打不开这份数据，或这个客户端连不上它。",
    "err.upgrade.not_newer": "这个版本不比现在的新。",
    "err.upgrade.nothing_staged": "没有准备好的升级。",
    "err.upgrade.online_disabled": "在线检查 Kraka 的更新已关闭。",
    "err.upgrade.online_disabled/build": "这个版本的 Kraka 在构建时就关掉了在线更新。",
    "err.upgrade.pinned": "版本被钉住了，请先解除钉住。",
    "err.upgrade.previously_failed": "这个版本上次试运行失败过；要再试请明确选择重试。",
    "err.upgrade.release_rejected": "取到的更新没有通过验证，没有采用；当前的版本不受影响。",
    "err.upgrade.release_rejected/bad_signature":
      "更新的签名不对，没有采用。这可能说明下载被篡改，或发布渠道配置错误。",
    "err.upgrade.release_rejected/wrong_target": "取到的更新不是给这个系统的，没有采用。",
    "err.upgrade.selfcheck_failed": "新版本的自检没有通过。",
    "err.upgrade.slot_invalid": "提议的新版本不能用。",
    "err.upgrade.stage_failed": "下载的更新没能准备好安装。",
    "err.upgrade.stage_failed/no_space": "磁盘空间不够，放不下更新。",
    "err.upgrade.unavailable": "这个 Kraka 不是从安装槽运行的，不能在这里升级。",
    "err.usage.query_too_large": "这次用量查询的分组太多，请缩小时间范围或少分几组。",
    "err.workspace.change_not_found": "内部状态不一致（Kraka 的缺陷）。",
    "err.workspace.change_open": "内部状态不一致（Kraka 的缺陷）。",
    "err.workspace.cleaned": "这个 worktree 的目录已清掉，要先重建。",
    "err.workspace.config_too_large": "仓库里的配置太多，无法确认信任；请清理配置文件。",
    "err.workspace.in_use": "工作区里还有对话，不能移除。",
    "err.workspace.last_in_project": "这是项目里最后一个工作区，要移除就移除整个项目。",
    "err.workspace.managed_worktree": 'Kraka 建的 worktree 要用"删除 worktree"来移除。',
    "err.workspace.not_active": "这个工作区不存在或已被移除。",
    "err.workspace.other_project": "这个工作区不属于这个项目。",
    "err.workspace.path_denied": "这个路径在拒读清单里。",
    "err.workspace.path_outside_root": "这个路径指到了工作区之外。",
    "err.workspace.root_invalid": "根目录的写法不对（要绝对路径）。",
    "err.workspace.root_overlaps": "这个目录与已有的工作区相同或互相包含。",
    "err.workspace.root_unusable": "这个目录不能用作工作区，或已经不在了。",
    "err.workspace.root_unusable/contains_data_dir":
      "这个目录包含 Kraka 的数据目录，不能作为工作区。请选一个子目录，或把数据目录挪到别处。",
    "err.workspace.root_unusable/contains_state_dir":
      "这个目录包含命令行的状态目录（设备钥匙放在那里），不能作为工作区。请选一个子目录，或者把 KRAKA_CLI_STATE 设到它外面。",
    "err.workspace.root_unusable/git_not_a_dir":
      "这个目录里的 .git 不是目录（例如手动添加的 worktree），这一版还不能把它登记成工作区。",
    "err.workspace.root_unusable/inside_data_dir":
      "这个目录在 Kraka 的数据目录里面，不能作为工作区。",
    "err.workspace.root_unusable/inside_state_dir":
      "这个目录在命令行的状态目录里面（设备钥匙放在那里），不能作为工作区。",
    "err.workspace.root_unusable/not_a_dir": "这不是一个目录。",
    "err.workspace.root_unusable/not_found": "这个目录不存在。",
    "err.workspace.root_unusable/unreadable": "读不了这个目录。",
    "err.workspace.scan_failed": "扫描途中读盘失败，稍后会再试。",
    "err.workspace.scan_too_large": "工作区太大，扫描超出上限。请检查忽略规则，或调大上限。",
    "install.warning.bundle_newer": "随这个客户端附带的后台程序比正在运行的新。",
    "install.warning.bundle_older": "随这个客户端附带的后台程序比正在运行的旧。",
    "install.warning.home_backed_up": "数据目录在会被备份的位置：备份里会带着对话与密钥文件。",
    "install.warning.home_missing": "这套数据的目录不存在，但它的登记还在。",
    "install.warning.linger_denied": "没能为你的用户打开 linger：注销之后 Kraka 后台会停下。",
    "install.warning.no_gui_session": "这台机器没有图形会话，后台服务的部分功能不可用。",
    "install.warning.no_sandbox": "这台机器上没有可用的沙箱，自建内核的每条命令都会询问。",
    "install.warning.pending_reload": "后台服务的登记已更新，下次启动时生效。",
    "install.warning.unknown": "安装时的提醒（{code}）",
    "install.warning.unmanaged_ssh":
      "后台是从 SSH 会话里起的、不受系统管理：断开连接可能结束它。建议改成受管并打开 linger。",
    "local.client.client_too_old": "这个客户端与 Kraka 后台的版本不兼容，请更新客户端。",
    "local.client.code_reused": "这个配对码已经用过，请对方重新生成一个。",
    "local.client.connection_lost": "连接断了，这一步没有做完；连上之后再试。",
    "local.client.daemon_too_old": "Kraka 后台的版本太旧，这个客户端连不上它，请更新 Kraka。",
    "local.client.daemon_unresponsive":
      "Kraka 后台没有响应。可以再等等，或确认之后结束它再启动：那会打断它手上的工作。",
    "local.client.desktop.bundle_invalid": "随桌面客户端附带的后台程序不能用，请重装桌面客户端。",
    "local.client.desktop.cli_failed": "随附的 Kraka 命令出错了。可以重试，或导出诊断信息。",
    "local.client.desktop.cli_timeout": "随附的 Kraka 命令没有及时完成。可以重试，或导出诊断信息。",
    "local.client.desktop.core_crash_loop": "桌面客户端的内部进程反复退出，请重新启动桌面客户端。",
    "local.client.desktop.core_unavailable":
      "桌面客户端的内部进程正在重新启动，稍后再试；刚才的命令结果不明，请核对。",
    "local.client.desktop.desk_dir_foreign": "桌面客户端的目录不属于你，为安全起见没有启动。",
    "local.client.desktop.editor_bad_path": "这个路径不在工作区里，没有打开。",
    "local.client.desktop.editor_failed": "编辑器没能打开这个文件。",
    "local.client.desktop.editor_missing": "这个文件不存在。",
    "local.client.desktop.editor_not_found": "找不到设置的编辑器。",
    "local.client.desktop.editor_remote":
      "这个文件在运行 Kraka 的那台机器上，这台设备打不开那里的编辑器。",
    "local.client.desktop.elevated": "请以普通方式打开 Kraka，不要以管理员身份运行。",
    "local.client.desktop.env_already_known": "这个环境已经在另一份档案里，请用那一份。",
    "local.client.desktop.forward_bind_failed": "本机的端口占不上，没能开始转发，换个时候再试。",
    "local.client.desktop.home_inside_desk": "数据目录不能放在桌面客户端的目录里，请换一个目录。",
    "local.client.desktop.key_locked": "屏幕锁着，设备密钥暂时用不了；解锁之后会自动重连。",
    "local.client.desktop.key_role_unsupported": "桌面客户端内部出错了（缺陷），诊断里记下了。",
    "local.client.desktop.launcher_refused": "桌面客户端内部出错了（缺陷），诊断里记下了。",
    "local.client.desktop.link_refused": "这个链接没有打开。",
    "local.client.desktop.meta_bad_key": "桌面客户端内部出错了（缺陷），诊断里记下了。",
    "local.client.desktop.meta_too_large": "桌面客户端内部出错了（缺陷），诊断里记下了。",
    "local.client.desktop.sandboxed_package":
      "这个桌面客户端是以隔离的包（如 Flatpak、Snap）运行的，够不着本机的后台服务。请改用官方的安装包。",
    "local.client.desktop.save_canceled": "已取消保存。",
    "local.client.desktop.sign_purpose_mismatch":
      "桌面客户端拒绝了一次不合规矩的签名请求，诊断里记下了。",
    "local.client.desktop.update_bad_format": "桌面客户端的更新清单格式不对，没有采用。",
    "local.client.desktop.update_bad_signature":
      "桌面客户端的更新签名不对，没有采用：这可能说明下载被篡改，或发布渠道配置错误。",
    "local.client.desktop.update_code_signature": "下载的更新的代码签名验不过，没有采用。",
    "local.client.desktop.update_hash_mismatch": "下载的更新与清单里的摘要对不上，没有采用。",
    "local.client.desktop.update_unreachable": "没能检查桌面客户端的更新，下一个周期再试。",
    "local.client.desktop.update_unsupported":
      "这个系统上桌面客户端不能自己更新，请手动下载新版本。",
    "local.client.desktop.update_wrong_product": "取到的更新不是这个桌面客户端的，没有采用。",
    "local.client.desktop.view_refused": "桌面客户端内部出错了（缺陷），诊断里记下了。",
    "local.client.desktop.workspace_unknown": "找不到这个工作区。",
    "local.client.env_changed":
      "这个位置上的 Kraka 现在是另一个环境，连接已暂停。可以为它新建一份记录，或断开。",
    "local.client.export_choice_required": "导出记录文件之前，请选择原样保留还是遮蔽疑似的秘密。",
    "local.client.frame_quota": "同时显示实时内容的地方太多，这里的内容在完成之后才显示。",
    "local.client.history_changed": "数据回到了较早的状态：这条命令的结果不明，没有重发，请核对。",
    "local.client.identity_changed":
      "这个环境的 Kraka 身份变了，连接已暂停。可能有人在冒充它：核实之后再信任新身份（本机），或重新配对（远程）。",
    "local.client.integrity_mismatch": "收到的文件与 Kraka 给的摘要对不上，没有保存。",
    "local.client.needs_daemon_update": "连着的 Kraka 后台太旧，不支持这个操作；请更新 Kraka。",
    "local.client.needs_pairing": "这台设备还没有与这个 Kraka 配对（或要重新配对）。",
    "local.client.not_coming_up": "Kraka 后台起不来，修复一次之后仍然不行。可以导出诊断信息。",
    "local.client.not_persisted":
      "这台设备没能记下这条在途的命令；客户端退出之后，它的结果可能无从核对。",
    "local.client.offline": "没有连上 Kraka，发不出去。",
    "local.client.pairing_abandoned": "这次配对已放弃，请重新开始。",
    "local.client.pairing_abandoned/identity_changed": "配对途中对方的身份变了，这次配对已放弃。",
    "local.client.pairing_abandoned/link_fp_mismatch":
      "配对链接里的指纹与对方出示的不符，没有认领：链接可能被改过，或你连到的不是它指向的 Kraka。",
    "local.client.pairing_abandoned/nonce_changed":
      "重新连上之后对方的答复与先前不一致，这次配对已放弃，这个码不能再用。",
    "local.client.pairing_refused": "对方没有接受这次配对。",
    "local.client.pairing_waiting": "正在等待主机批准。",
    "local.client.request_too_large": "内容超过了这台设备能发的上限，没有发出。",
    "local.client.resend_window_passed": "这条命令发出超过 24 小时仍不知道结果，不再重发，请核对。",
    "local.client.scope_denied": "这台设备不能看这里的内容。",
    "local.client.scope_removed": "它已经被删除了。",
    "local.client.storage_full":
      "这台设备上给 Kraka 的存储已满，这次运行不再把内容存到本地（显示不受影响）。",
    "local.client.stream_broken": "传输中断了，收到的内容不完整，没有保存。",
    "local.client.tier_insufficient": "这台设备的权限不够做这件事。",
    "local.client.tls_mismatch": "这个地址出示的证书与记下的不同，连接已暂停。核实之后才接受它。",
    "local.client.too_many_subscriptions": "同时打开的对话与面板太多了，先关掉几个。",
    "local.generic": "出了问题（{name}）。",
    "local.threads.conflict": "这个对话在另一台设备上有了变化，请重试。",
    "local.threads.invalid": "这项变更已不适用于这个对话。",
    "local.web.a2hs_ios": '点底部的分享按钮，选"添加到主屏幕"，然后从主屏幕打开 Kraka。',
    "local.web.already_paired": "这个浏览器已经是这个 Kraka 的一台设备（{name}）。",
    "local.web.camera_unavailable": "没有可用的摄像头，可以粘贴链接或输入配对码。",
    "local.web.catalog_changed": "连接时保存的路线变了，请再试一次。",
    "local.web.crypto_unavailable": "这个浏览器不能生成受保护的设备密钥。",
    "local.web.insecure_context":
      "请用 https 地址打开 Kraka：用 IP 加 http 访问，或证书不被浏览器信任时，浏览器不提供设备密钥与推送。",
    "local.web.ios_two_devices":
      "这台 iPhone 上的 Safari 里可能还有一台网页设备，不用的话请吊销它。",
    "local.web.key_unusable":
      "这个浏览器里的设备密钥用不了了，请重新配对；旧的那台设备请在全权设备上吊销。",
    "local.web.maybe_lost":
      "如果这个浏览器以前配对过，它的设备密钥可能已被浏览器清掉：旧的那台设备仍在设备列表里，请在一台全权设备上吊销它。",
    "local.web.origin_mismatch":
      "这个页面不是从这个浏览器信任的 Kraka 地址打开的。请从主机给出的地址打开 Kraka。",
    "local.web.pair_bad_code": "配对码或链接的格式不对。",
    "local.web.pair_busy": "另一个标签页正在配对。",
    "local.web.pair_other_origin":
      "这个链接指向另一个地址（{host}）。设备密钥是按地址存的：请在那个地址上打开它，或在这里输入配对码。",
    "local.web.push_denied": "通知被浏览器拦下了，请在浏览器或系统的设置里允许 Kraka 的通知。",
    "local.web.push_disabled_by_daemon": "推送在 Kraka 的设置里关着（这是对所有设备的设置）。",
    "local.web.push_disabled_by_daemon/key_unavailable": "推送暂不可用，稍后再试。",
    "local.web.push_endpoint_rejected": "这个浏览器的推送服务不在 Kraka 允许的名单里。",
    "local.web.push_failed": "没能开启通知（这是 Kraka 的缺陷，诊断里记下了）。",
    "local.web.push_needs_home_screen":
      "在这台设备上，要先把 Kraka 添加到主屏幕、从主屏幕打开，才能收到通知。",
    "local.web.push_notification": "Kraka：有待处理的事项",
    "local.web.push_unsupported": "这个浏览器不支持网页推送。",
    "local.web.reload_pending": "页面需要更新。先把输入框里的话发出去或复制下来，再重新加载。",
    "local.web.share_own_device":
      "这个浏览器已经是这个 Kraka 的设备，分享的对话就在你的对话列表里。",
    "local.web.share_unavailable": "这个分享链接已经用过或已过期，请分享的人重新生成。",
    "local.web.storage_unavailable":
      "浏览器不让本站存数据（可能是隐私模式，或存储已满），无法保存设备密钥。",
    "local.web.unsupported": "这个浏览器缺少 Kraka 需要的功能（{missing}），请换一个较新的浏览器。",
    "notice.adapter.acp.client_method_refused":
      "这个 ACP agent 想直接读写文件或用终端（{method}），Kraka 不提供这些，已拒绝。",
    "notice.adapter.acp.mcp_transport_unsupported":
      "这个 ACP agent 收不了 HTTP 形态的 MCP server {server_id}，没有交给它。",
    "notice.adapter.acp.mcp_unverified":
      "交给这个 ACP agent 的 {servers} 个 MCP server 有没有装上，Kraka 看不到。",
    "notice.adapter.acp.native_mode": '这个 ACP agent 现在处于它自己的"{mode}"模式。',
    "notice.adapter.acp.no_once_option":
      '它没有提供"只这一次"的选项，Kraka 不替你选"总是允许"，已按拒绝送达。',
    "notice.adapter.acp.question_declined":
      "这个 ACP agent 提了一个 Kraka 呈现不了的问题，已回绝。",
    "notice.adapter.acp.question_declined/invalid_answer":
      "回答对不上这个 ACP agent 要的格式，已回绝。",
    "notice.adapter.acp.question_declined/url_mode":
      "这个 ACP agent 要你去一个网址填写信息，Kraka 不转交这种请求，已回绝。",
    "notice.adapter.activity_unrecorded":
      "Kraka 正在停止或升级时，该 agent 有 {events} 件事没有记下。",
    "notice.adapter.claude_code.config_not_applied": "Claude Code 没有接受这次的 MCP 配置。",
    "notice.adapter.claude_code.mcp_server_failed":
      "给 Claude Code 的 MCP server {server_id} 没有连上（{status}）。",
    "notice.adapter.codex.elicitation_declined":
      "一个 MCP server（{server_id}）想向你要输入，Kraka 目前不支持，已回绝。",
    "notice.adapter.codex.mcp_server_failed":
      "给 Codex 的 MCP server {server_id} 没有连上（{status}）。",
    "notice.adapter.codex.server_request_rejected":
      "Codex 发来了 Kraka 不承接的请求（{method}），已自动作答。",
    "notice.adapter.event_dropped": "该 agent 报告的一件事没有记下（{name}）。",
    "notice.adapter.events_after_close": "会话关闭之后该 agent 又发来 {count} 件事，没有记下。",
    "notice.adapter.flood":
      "该 agent 这一轮发来的内容过多（已记 {entries} 条），Kraka 已停止接收。",
    "notice.adapter.opencode.events_missed":
      "与 OpenCode 的事件流断过，有一段活动可能没有记下{backfilled_text}。",
    "notice.adapter.opencode.form_unsupported": "OpenCode 发来一张 Kraka 显示不了的表单，已取消。",
    "notice.adapter.opencode.mcp_server_failed":
      "给 OpenCode 的 MCP server {server_id} 没有连上（{status}）。",
    "notice.adapter.pi.input_mutated":
      "一次调用（{tool}）实际执行的参数与批准的不同：别的扩展在批准之后改了它。",
    "notice.adapter.pi.interject_dropped": "中断时清掉了 {count} 条还没送到的插话。",
    "notice.adapter.pi.mcp_server_failed": "给 Pi 的 MCP server {server_id} 没有连上。",
    "notice.adapter.pi.mcp_server_failed/register": "给 Pi 的 MCP server {server_id} 没能注册。",
    "notice.adapter.pi.ui_request_declined": "别的 Pi 扩展想要你输入（{method}），已自动取消。",
    "notice.adapter.recording": "正在录制：这个 agent 的原始通信正被录到本机的录制目录里。",
    "notice.agents.mcp_unattached": "委派用的工具没有装上，这个执行者这次不能委派。",
    "notice.agents.reply_delivered": "子代理的回话已交给委派它的执行者。",
    "notice.agents.stopped": "你停下了这个对话之下的全部工作（{turns} 轮）。",
    "notice.agents.token_limit":
      "这次请求用的 token 到了上限（{used, tokens}/{limit, tokens}），不再派新的子代理。",
    "notice.agents.wake_skipped": "子代理回话了，但这次没有叫起主代理。",
    "notice.agents.wake_skipped/limit":
      "子代理回话了，但主代理被叫起来的次数到了上限，这次没有叫起它。",
    "notice.agents.wake_skipped/tokens":
      "子代理回话了，但这次请求的 token 到了上限，没有叫起主代理。",
    "notice.binding.cap_downgraded":
      "这个执行者的实际表现与它的声明不符，Kraka 下调了它的几项能力（{changes_count} 项）。",
    "notice.binding.native_session_ahead": "原生会话里可能有 Kraka 没有记下的内容。",
    "notice.binding.native_session_replaced":
      "原来的原生会话用不了，Kraka 另起了一个，并把完整的交接单交给了它。",
    "notice.binding.native_session_replaced/corrupt":
      "原来的原生会话读不了，Kraka 另起了一个，并把完整的交接单交给了它。",
    "notice.binding.native_session_replaced/diverged":
      "原来的原生会话在 Kraka 之外被改过，Kraka 另起了一个，并把完整的交接单交给了它。",
    "notice.binding.native_session_replaced/gone":
      "原来的原生会话已经不在了，Kraka 另起了一个，并把完整的交接单交给了它。",
    "notice.binding.reattach_unverifiable": "Kraka 无法得知这个会话是否在别处被续写过。",
    "notice.context.nothing_to_compact": "没有可以压缩的内容。",
    "notice.context.silent_truncation":
      "模型供应商可能悄悄截掉了一部分输入（估计 {tokens_est, tokens}，它报告收到 {tokens_reported, tokens}）。",
    "notice.context.summary_truncated": "压缩的摘要被截断了，可能不全。",
    "notice.conv.imported": "这个对话是从文件导入的只读归档（导出于 {exported_ts_ms, time}）。",
    "notice.cred.revoke_unconfirmed":
      "没能确认 {provider_name} 那边已经断开。请到 {provider_name} 的账户设置里断开 Kraka。",
    "notice.cred.storage_retired":
      "有 {count} 份凭据原先存放在系统钥匙串里，这个系统版本上它不再安全，已清除，请重新添加。",
    "notice.daemon.crash_suspect": "Kraka 上次可能是在这一轮里崩溃的。",
    "notice.exec.login_env_unavailable":
      "取不到你的登录环境，命令改用 Kraka 自己的（清洗过的）环境运行。",
    "notice.ext.command_not_expanded": "命令 {name} 没有展开。",
    "notice.ext.config_invalid": "扩展的配置有 {diags_count} 处问题，相应的项没有生效。",
    "notice.ext.hook_continue_limit": "钩子 {hook_id} 要求继续的次数到了上限（{continues} 次）。",
    "notice.ext.hook_failed": "钩子 {hook_id} 失败了{vetoed_text}。",
    "notice.ext.hook_failed/spawn_failed": "钩子 {hook_id} 起不来{vetoed_text}。",
    "notice.ext.hook_failed/timeout": "钩子 {hook_id} 超时{vetoed_text}。",
    "notice.ext.repo_config_skipped":
      "工作区未受信（或配置变了），本轮没有加载仓库里的 {items} 项配置。",
    "notice.generic.error": "出了问题（{code}）。",
    "notice.generic.info": "系统说明（{code}）。",
    "notice.generic.warn": "需要注意（{code}）。",
    "notice.git.filters_skipped":
      "这个仓库用了内容过滤器（如 LFS），Kraka 不运行它们：检出的是库里的原样内容，这些文件经 Kraka 提交不了，推送也不上传 LFS 对象。",
    "notice.git.lock_left": "仓库里可能遗留了锁文件（{locks_count} 个），请看一眼。",
    "notice.git.worktree_orphans": "发现 {count} 个不属于任何对话的 worktree 目录。",
    "notice.handoff.native_restart":
      "原生会话被替换，Kraka 把完整的交接单（约 {est_tokens, tokens} token）交给了新会话，可以展开查看。",
    "notice.handoff.recall_unattached": "查历史的工具没有装上，这个执行者这一次查不到旧的记录。",
    "notice.kernel.calls_dropped": "模型一次要调用的工具超过 {limit} 个，超出的没有执行。",
    "notice.kernel.replay_dropped":
      "历史里有 {count} 项内容这个模型不接受，这一步发请求时省略了它们。",
    "notice.mcp.tools_changed":
      "MCP server {server_id} 的工具变了：新增 {added_n}、去掉 {removed_n}、改了 {changed_n}。",
    "notice.pack.pin_unavailable": "钉住的数据包版本 {pack} {version} 不在这台机器上，没有采用。",
    "notice.pack.rejected": "数据包 {pack} {version} 被拒收了。",
    "notice.pair.attempts_exhausted": "有人用这个配对码连续试错了 {failures} 次，配对已作废。",
    "notice.policy.degraded": "策略在这个执行者上已自动收紧。",
    "notice.project.scratch_kept": "临时目录 {root} 里还有文件，已留在磁盘上。",
    "notice.question.undelivered": "回答没有送达该 agent。",
    "notice.remote.forwarding_seen":
      "经入口 {entrypoint_name} 的连接带着转发的痕迹（{header}），与你声明的加密终止方可能不符。",
    "notice.remote.identity_replaced":
      "Kraka 的身份密钥是这次启动时新生成的，已配对的设备要重新配对。",
    "notice.repo_config.key_ignored":
      "仓库配置 {path} 里有 {keys_count} 个键不被采用（仓库不能设这些）。",
    "notice.sandbox.selfcheck_failed":
      "沙箱的自检没有通过（{check}），这台机器上每条命令都会询问。",
    "notice.sandbox.setting_ignored": "设置 {key} 的第 {index} 项被忽略了。",
    "notice.setting.constraint_fallback":
      "几个设置互相冲突（{constraint}），涉及的设置此刻按缺省值运行。",
    "notice.setting.startup_key_ignored":
      "daemon.toml 里有 {keys_count} 个启动设置被忽略，此刻按缺省值运行。",
    "notice.setting.value_ignored": "有 {keys_count} 个设置的值不被接受，此刻按缺省值运行。",
    "notice.store.full":
      "磁盘空间不足：Kraka 暂时存不下新的内容，有轮次的结束还没记下。腾出空间后会自动补上。",
    "notice.store.workspace_db_reset":
      "检查点的数据库损坏，已改名留存并重置：此前的检查点都不可用，各工作区在重建基线。若当时有未完成的回退，它的记录已丢失，请核对工作区。",
    "notice.turn.auto_turn_skipped":
      "一个后台作业结束了，但自动开轮的次数已用完，这次没有自动处理。",
    "notice.turn.effort_ignored": '所选的思考强度"{requested}"在这个模型上没有，用的是缺省档。',
    "notice.turn.end_unsettled":
      "有 {unsettled_batches} 个轮次的结束还没记下（磁盘空间不足），腾出空间后会自动补上。",
    "notice.turn.model_override_ignored": "这一轮要求的模型没有生效。",
    "notice.turn.model_override_ignored/binding_kind":
      "这种执行者不能按轮次换模型，这一轮照旧用原来的模型。",
    "notice.turn.model_override_ignored/unsupported":
      "这个执行者不支持所选的模型，这一轮照旧用原来的模型。",
    "notice.upgrade.download_rejected":
      "取到的 Kraka 新版本{version_text}没有通过验证，没有采用；当前的版本不受影响。",
    "notice.upgrade.download_rejected/bad_signature":
      "取到的 Kraka 新版本{version_text}签名不对，没有采用；当前的版本不受影响。这可能说明下载被篡改，或发布渠道配置错误。",
    "notice.upgrade.download_rejected/incompatible":
      "取到的 Kraka 新版本{version_text}与这份数据不兼容，没有采用；当前的版本不受影响。",
    "notice.upgrade.download_rejected/selfcheck_failed":
      "取到的 Kraka 新版本{version_text}在这台机器上自检没有通过，没有采用；当前的版本不受影响。",
    "notice.upgrade.download_rejected/selfcheck_mismatch":
      "取到的 Kraka 新版本{version_text}自报的版本与发布清单不符（打包出了错），没有采用；当前的版本不受影响。",
    "notice.upgrade.download_rejected/slot_conflict":
      "取到的 Kraka 新版本{version_text}与这台机器上已有的同版本不是同一份文件，没有覆盖它；当前的版本不受影响。",
    "notice.upgrade.download_rejected/too_new":
      "取到的 Kraka 新版本{version_text}用了这个版本认不得的格式，没有采用；当前的版本不受影响。",
    "notice.upgrade.download_rejected/wrong_target":
      "取到的 Kraka 新版本{version_text}不是给这个系统的，没有采用；当前的版本不受影响。",
    "notice.workspace.baseline_failed":
      "工作区的第一次备份没有建成，命令与外部 agent 的改动暂时回退不了。",
    "notice.workspace.baseline_failed/io": "读盘出错，工作区的第一次备份没有建成。",
    "notice.workspace.baseline_failed/no_space": "磁盘空间不足，工作区的第一次备份没有建成。",
    "notice.workspace.baseline_failed/too_large": "工作区太大，第一次备份没有建成。",
    "notice.workspace.baseline_failed/too_many_entries":
      "工作区的文件太多，第一次备份没有建成。请检查忽略规则。",
    "notice.workspace.protected_changed":
      "有受保护的文件被新建或改了（{paths_count} 个）。Kraka 没有删除或复原它们，请看一眼。",
    "notice.workspace.rolled_back": "回退做完了：{items} 个文件，{conflicts} 个冲突待处理。",
    "notice.workspace.root_missing": "工作区 {workspace_name} 的根目录不在了。",
    "notice.workspace.worktree_dir_left": "一个 worktree 的目录没能删掉，还留在 {root}。",
    "notice.workspace.worktree_kept":
      "带改动的独立工作副本（分支 {branch}，{commits} 个提交、{uncommitted} 处没提交）已保留在 {root}。",
    "notice.workspace.worktree_kept/child_deleted":
      "子代理 {name} 的对话删除了，它带改动的副本（分支 {branch}）保留在 {root}。",
    "notice.workspace.worktree_kept/child_discarded":
      "回退之后，子代理 {name} 在它自己的副本（分支 {branch}）里的改动没有动，副本保留在 {root}。",
    "notice.workspace.worktree_kept/conv_gone":
      "最后一条对话删除了，带改动的 worktree（分支 {branch}）保留在 {root}。",
    "notice.workspace.worktree_kept/relocated":
      "最后一条对话搬走了，带改动的 worktree（分支 {branch}）保留在 {root}。",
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
    "say.addp.creates_at": "将创建 {path}",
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
    "say.addp.signed_in": "账号 {login}",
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
    "say.agent.breadcrumb": "子代理 {name} · 由「{parent_title}」委派 · {executor}",
    "say.agent.card_ask_again": "再对 {name} 说",
    "say.agent.card_at": "你让 {executor} 去做",
    "say.agent.card_delegate": "委派给 {name}（{executor} {model}）",
    "say.agent.changes_incomplete": "这份清单不全：有的改动没有被记录。",
    "say.agent.child_method_unavailable.handoff": "子代理不能换执行者；要换人，另派一个。",
    "say.agent.child_method_unavailable.policy": "策略只在主对话里设。",
    "say.agent.child_method_unavailable.relocate":
      "子代理不能单独搬。共用工作区的随主对话一起搬，带独立工作副本的留在自己的 worktree 里。",
    "say.agent.child_method_unavailable.remove": "子代理的对话随主对话一起删除，不能单独删。",
    "say.agent.child_method_unavailable.rewind": "请从主对话回退，连同其后的委派一起。",
    "say.agent.delegate_account": "用的是谁的账户：{account}",
    "say.agent.delegate_scope_default": "这个对话里可以用 {executor}",
    "say.agent.delete_family": "它的 {n} 条子代理对话会一并删除。",
    "say.agent.detached": "主对话回退到了它之前，它已被脱开，只能看。",
    "say.agent.direct_talk_note":
      "你与它说的话留在这里；主代理只会被告知你与它说过话，以及它此后改了哪些文件。",
    "say.agent.handoff_with_background":
      "还有 {n} 个后台子代理在跑；换执行者不会停下它们，它们的回话会交给新的执行者。",
    "say.agent.interrupted_restart": "被打断（Kraka 重启）",
    "say.agent.own_copy": "在自己的工作副本里做",
    "say.agent.status_open": "进行中",
    "say.agent.status_queued": "排队",
    "say.agent.status_running": "在跑",
    "say.agent.status_waiting_agents": "在等它自己的子代理",
    "say.agent.status_waiting_you": "在等你批准（{n}）",
    "say.agent.waiting_n": "等待子代理（{n} 个在运行）",
    "say.agent.woke_parent": "这条回话叫起了主代理",
    "say.agents.active": "{n} 个进行中",
    "say.agents.asks": "{n} 个等你处理",
    "say.agents.asks_you": "在问你",
    "say.agents.brief": "任务说明",
    "say.agents.brought": "来自子代理「{title}」：",
    "say.agents.ceiling": "权限上限：{mode}",
    "say.agents.ended": "{n} 个已结束",
    "say.agents.from": "由「{title}」派出",
    "say.agents.from_unknown": "由另一个对话派出",
    "say.agents.group.active": "进行中",
    "say.agents.group.ended": "已结束",
    "say.agents.group.waiting": "等你处理",
    "say.agents.isolated": "独立工作树",
    "say.agents.more_ended": "更早结束的 {n} 个",
    "say.agents.more_queued": "还有 {n} 个在排队",
    "say.agents.more_replies": "更早的 {n} 条回复",
    "say.agents.native": "在本对话内运行，只能查看",
    "say.agents.no_match": "没有匹配的子代理",
    "say.agents.none": "还没有子代理",
    "say.agents.reply": "子代理的回复",
    "say.agents.reply_from": "子代理「{title}」的回复",
    "say.agents.result": "结果",
    "say.agents.steps": "{n} 步",
    "say.agents.title": "子代理",
    "say.agents.unfinished": "没有完成",
    "say.agents.via": "它派出的「{title}」",
    "say.agents.wants_run": "想运行",
    "say.agents.wants_secret": "需要你提供密钥",
    "say.appr.already_resolved": "已被{by_device}{decision_text}",
    "say.appr.delivered": "已送达",
    "say.appr.delivery_failed": "裁决没有送达。这一轮没有被结束，可以停止它。",
    "say.appr.delivery_late": "迟到的送达确认",
    "say.appr.delivery_moot": "它已经不在等这个回答",
    "say.appr.delivery_pending": "已记录，正在送给它",
    "say.appr.deny_at": "到 {deadline, time} 没人回答就按拒绝处理",
    "say.appr.deny_ends_turn": "拒绝会结束这一轮",
    "say.appr.evidence": "证据：{source_text}，{confidence_text}，被拦下的是 {resource}",
    "say.appr.from_script": "出自一段脚本的第 {ordinal} 个调用",
    "say.appr.held_connection": "这个连接正挂着等你：批准之后放行，命令不必重跑。",
    "say.appr.high_risk": "高风险",
    "say.appr.host_is_egress": "允许一个主机，就是相信它不会成为外发的落点。",
    "say.appr.its_reason": "这是它的说法",
    "say.appr.late_deny_prompt": "已被另一台设备批准，要中断这一轮吗？",
    "say.appr.long_term": "这是一条长期的许可，会用于以后的对话。",
    "say.appr.need_full_device": "需要在完整权限的设备上回答",
    "say.appr.no_evidence": "Kraka 没有确认这次失败由沙箱引起。",
    "say.appr.note_unsupported": "这个 agent 收不到附言。",
    "say.appr.observed_parse": "命令的解析出自 Kraka，实际执行由该 agent 决定。",
    "say.appr.one_call": "批准的是这一个调用，不是整段脚本。",
    "say.appr.project_relative": "在本项目的每个工作区里按相对路径适用，对话搬了之后照样适用。",
    "say.appr.remember_differs": "实际记住的与预先显示的不同，以这里为准。",
    "say.appr.remember_what": "将被记住的是：{what}",
    "say.appr.rerun_after_allow": "这一次已被拦下，批准之后命令要再跑一次。",
    "say.appr.rules_not_boundary": "规则不是边界：带重定向等写法的命令不被命中。",
    "say.appr.subagent_asks": "子代理「{name}」（{executor}）在请求，属于对话「{title}」",
    "say.appr.turn_covers_script": '选"这一轮之内"也会放行这段脚本之后的同类请求。',
    "say.appr.unsandboxed": "不受沙箱限制，也不经出口代理。",
    "say.appr.via_grant": "由已有的授权代答",
    "say.appr.via_policy": "由策略代答",
    "say.appr.waits_forever": "一直等，直到有人回答",
    "say.ask.approval": "需要批准",
    "say.ask.label": "等你处理",
    "say.ask.limit": "已到用量上限",
    "say.ask.page": "{n}/{total}",
    "say.ask.plan": "计划待确认",
    "say.ask.question": "提问",
    "say.ask.resets": "{time} 重置",
    "say.ask.review": "已完成，待查看",
    "say.ask.review_plain": "没有改动文件",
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
    "say.composer.preset.ask": "询问",
    "say.composer.preset.full_access": "全开",
    "say.composer.preset.unattended": "放手",
    "say.composer.preset.workspace_auto": "自动",
    "say.composer.queue_held": "已停住",
    "say.composer.rename_hint": "新标题",
    "say.composer.search": "搜索",
    "say.composer.stopping": "正在停止",
    "say.composer.too_long": "消息太长了，至多 1 MiB。",
    "say.conn.connected": "已连接",
    "say.conn.connecting": "正在连接 Kraka…",
    "say.conn.draining": "正在停止或升级",
    "say.conn.frames_off": "实时内容已关闭，内容会一段一段出现。",
    "say.conn.lagging": "这台设备跟不上了，显示的可能不是最新的。",
    "say.conn.local": "本机",
    "say.conn.offline": "未连接",
    "say.conn.offline_action": "离线时不能做这件事。",
    "say.conn.offline_send": "没有连上 Kraka，发不出去；连上之后再发。你写的内容还在输入框里。",
    "say.conn.preparing": "正在准备…",
    "say.conn.reconnecting": "连接断了，{seconds} 秒后重连。",
    "say.conn.reconnecting_now": "正在重连…",
    "say.conn.remote": "远程",
    "say.conn.resyncing_stream": "正在补齐断线期间的内容…",
    "say.conn.safe_mode": "安全模式",
    "say.conn.start_failed": "本地环境无法启动",
    "say.conn.stopping": "正在退出",
    "say.conv.created_by_agent": "由{title}这条对话里的代理新建",
    "say.conv.created_by_deleted": "由已删除的对话里的代理新建",
    "say.conv.delete_retained": "内容仍被 {n} 个分叉引用而保留；对你来说它已删除。",
    "say.conv.imported": "已导入的只读归档（来自 {source}，导出于 {exported, time}）",
    "say.conv.relocation_boundary":
      "这一轮在对话搬走之前，回退、重试、编辑都到不了。要从这里重来，请分叉。",
    "say.conv.sharing": "正在分享",
    "say.conv.timers_end_on_restart": "Kraka 重启时，没到点的定时随之结束，不会补开轮次。",
    "say.conv.timers_pending": "{n} 个定时在等，最近一个在 {next, time} 到点",
    "say.conv.tool_mode": "工具模式：{mode_text}",
    "say.conv.tool_mode_next": "从下一轮起改用：{mode_text}",
    "say.conv.unbound": "原来的执行者不可用，这个对话现在没有执行者。请换一个执行者。",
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
    "say.cred.data_policy.anthropic": "Anthropic 的 API：数据按 Anthropic 的商业条款处理。",
    "say.cred.data_policy.google": "Google Gemini 的 API：数据按 Google 的 API 条款处理。",
    "say.cred.data_policy.openai":
      "OpenAI：API key 与 ChatGPT 登录的数据政策不同，以 OpenAI 的条款为准。",
    "say.cred.data_policy.unknown": "这个端点背后是谁、怎样处理数据，Kraka 不知道。",
    "say.cred.host_only": "只发往这个主机：{host}",
    "say.cred.loopback.done": "已收到登录的结果，可以关掉这个页面，回到 Kraka。",
    "say.cred.loopback.failed": "登录没有完成，请回到 Kraka 再试一次。",
    "say.cred.loopback.not_found": "找不到。",
    "say.cred.paste_redirect":
      "登录之后浏览器会停在一个打不开的地址上，把地址栏里的整个地址粘贴到这里。",
    "say.cred.purge_note": "订阅登录不会被自动断开，请到供应商的账户页里断开。",
    "say.cred.remove_local_only": "只移除这台机器上的。要让这把 key 失效，请到供应商那里作废它。",
    "say.cred.remove_revoke": "Kraka 会请对方断开；没有得到确认时会告诉你。",
    "say.cred.storage_file": "存放在只有你这个系统用户读得到的文件里；同一用户下的其他程序读得到。",
    "say.cred.storage_keychain": "存放在系统钥匙串里。",
    "say.ctx.agent_compacted": "它压缩过上下文 {n} 次。",
    "say.ctx.auto_off": "自动压缩已关闭。",
    "say.ctx.not_yet": "还没有向模型发过请求。",
    "say.ctx.observed":
      "它报告上下文已用 {used_tokens, tokens} token{window_text}（由它报告，不是 Kraka 的估算）。",
    "say.ctx.unknown_external": "Kraka 不知道它的上下文里有什么。",
    "say.ctx.usage":
      "下一个请求约 {est, tokens} token，占窗口的 {pct}%；离自动压缩还有约 {left, tokens}（估算）。",
    "say.ctxw.about": "上下文约 {n}%",
    "say.ctxw.auto": "到 {at} 时自动压缩",
    "say.ctxw.compact_does": "概括之前的对话",
    "say.ctxw.tip": "已用 {used} / {window} tokens",
    "say.ctxw.tip_about": "已用 {used} / 约 {window} tokens",
    "say.ctxw.word": "上下文 {n}%",
    "say.daemon.draining": "Kraka 正准备停止或升级，不再开始新的轮次。",
    "say.daemon.prev_crash":
      "Kraka 上次异常结束：进行中的轮次已标为被打断，Kraka 没有自动接着做任何事。",
    "say.daemon.safe_mode":
      "Kraka 处于安全模式：只能看与导出诊断包。显示的是最后记下的情况，不是现在的。",
    "say.daemon.store_full": "磁盘空间不足；上次被打断的工作还没有了结。腾出空间后会自动补上。",
    "say.desk.ask": "还有 {n} 个对话在运行",
    "say.desk.ask_detail":
      "{name} 退出后它们可以在后台继续运行，也可以现在停下。{name} 会记住你的选择。",
    "say.desk.closing_does_not_stop":
      "关掉窗口或退出桌面客户端，不会停下正在进行的工作：它在后台服务里照常做完，下次打开或从别的设备都看得到。",
    "say.desk.confirm_restart_busy":
      "重启会打断 {turns} 个正在进行的轮次、重开 {terminals} 个终端。仍要重启吗？",
    "say.desk.confirm_synced_home":
      "这个位置会被同步到别处，而数据目录不加密：对话与凭据文件会随之被同步出去。仍要使用这个位置吗？",
    "say.desk.home_backed_up":
      "Kraka 的数据目录在时间机器会备份的位置，备份里会带着对话与密钥文件。不想这样，可以在终端里运行：{command}",
    "say.desk.no_sandbox": "这台机器上没有可用的沙箱：自建内核的每条命令都会先问你。",
    "say.desk.notify_only_while_running":
      "只有桌面客户端在运行时才有通知：它不随登录自动启动（后台服务会）。",
    "say.desk.notify_shell.env_changed":
      "这个位置上的 Kraka 现在是另一个环境，连接已暂停，打开 Kraka 处理。",
    "say.desk.notify_shell.identity_changed":
      "这个环境的 Kraka 身份变了，连接已暂停，打开 Kraka 处理。",
    "say.desk.notify_shell.install_blocked": "后台服务的登记被系统挡住了，打开 Kraka 看怎样处理。",
    "say.desk.notify_shell.tls_mismatch":
      "远程地址的证书与记下的不同，连接已暂停，打开 Kraka 处理。",
    "say.desk.notify_shell.unresponsive": "Kraka 后台没有响应，打开 Kraka 决定是否结束它。",
    "say.desk.notify_shell.update_ready": "桌面客户端的更新已就绪。",
    "say.desk.peer_rejected": "从 Kraka 的终端里启动的程序不能连接 Kraka；请从系统的启动器打开。",
    "say.desk.pending_reload": "后台服务的登记已更新，下次登录（或重启后台服务）后生效。",
    "say.desk.preview_title": "预览 · {host_port}",
    "say.desk.running": "{n} 个对话在运行",
    "say.desk.sleep_explain":
      "机器睡眠超过 5 分钟，正在进行的自建内核轮次会被标为被打断，醒来之后由你选择是否继续；外部 agent 的轮次由它自己处置。",
    "say.desk.tray_first_close":
      "Kraka 桌面还在通知区域里运行；后台服务与它无关，退出桌面客户端不会停下正在进行的工作。",
    "say.desk.update_needs_daemon":
      "新的桌面客户端可能需要先更新后台服务，所以没有自动安装；看过这句话之后仍可以手动安装。",
    "say.desk.waiting": "{n} 个在等你",
    "say.desk.warn_other": "安装时的提醒（{code}）：{message}",
    "say.desk.windows_pairing":
      "这台电脑上的桌面应用暂时无法自行登记。请改用浏览器连接：运行 `kraka start --print-pairing`。",
    "say.desk.wrong_arch":
      "这是给 Intel 芯片的版本，正在 Apple 芯片上经转译运行，会慢一些，后台服务也会一直取 Intel 的版本。建议下载 Apple 芯片的版本。",
    "say.dev.capped": '这台设备最高是"受限"。要给它"全权"，须在运行 Kraka 的那台电脑上确认。',
    "say.dev.capped_reason": "经 {entrypoint_name} 连接时是受限：这个入口的加密在第三方解开。",
    "say.dev.check_code": "请确认另一块屏幕上显示的是同一个代码。",
    "say.dev.confirmed_by": "由 {device_name} 确认",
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
    "say.dev.full_is_shell": "全权等同于在这台主机上的 shell。",
    "say.dev.full_third_party": "终止加密的一方从此可以以全权冒充这台设备。",
    "say.dev.idle_after": "{n} 分钟后",
    "say.dev.idle_exit": "空闲时停止",
    "say.dev.idle_exit_body":
      "Kraka 在后台运行；没有打开的窗口、没有运行中的任务且 Tailscale 关闭时，过这么久就会停止。",
    "say.dev.idle_never": "从不",
    "say.dev.invite_row": "邀请，{expiry}",
    "say.dev.invites": "邀请",
    "say.dev.key_not_hardware": "未绑定硬件",
    "say.dev.label": "{system} 上的 {app}",
    "say.dev.list": "设备",
    "say.dev.loopback_only": "这个地址只在这台电脑上可用",
    "say.dev.network_only": "设备需要在同一个网络中",
    "say.dev.never_seen": "尚未连接",
    "say.dev.new_local_device":
      "新登记了一台本机设备：{name}（{kind}，{platform}），{registered, time}。不是你的？请吊销它。",
    "say.dev.no_address": "还没有其他设备能连上的地址",
    "say.dev.none": "还没有其他设备",
    "say.dev.online": "在线",
    "say.dev.owner": "所有者",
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
    "say.dev.revoke_done_1": "已经读走的内容收不回，已经批准并执行的动作不会撤销。",
    "say.dev.revoke_done_2":
      "没有带外的吊销途径：手边没有另一台全权设备时，只能回到运行 Kraka 的电脑前。",
    "say.dev.revoke_title": "撤销 {name} 的访问？",
    "say.dev.scan": "用另一台设备扫码，或打开这个地址",
    "say.dev.seen": "{when}在线",
    "say.dev.self_reported": "设备自报",
    "say.dev.tailnet_only": "设备需要在同一个 tailnet 中",
    "say.dev.this_device": "本机",
    "say.dev.unknown_device": "另一台设备",
    "say.dev.unnamed": "新设备",
    "say.dev.wants": "{name} 请求连接",
    "say.diag.log_level": "诊断日志的级别不是缺省：记得更详细，诊断包也更大。",
    "say.diag.omitted_scrub": "诊断包里有文件因为过滤不了没有放进去。",
    "say.diag.sink_degraded": "诊断日志此刻写不全。",
    "say.diff.agent_unaware": "它不知道文件被改回，除非你把这件事告诉它。",
    "say.diff.ambient": "还有你自己或别的工具改过",
    "say.diff.base_baseline": "相对工作区的基线",
    "say.diff.base_commit": "相对提交 {head} 时",
    "say.diff.base_partial": "相对评审基准（提交 {head}，只换了提交进去的路径）",
    "say.diff.binary": "二进制文件",
    "say.diff.changed_after_commit": "它在提交之后又改过",
    "say.diff.changes_elsewhere": "这条对话在 {workspace} 里还有改动",
    "say.diff.compared": "改了什么是比对出来的",
    "say.diff.incomplete": "这一轮里有一步没有被记录，它的改动可能不在这里；这一轮不能回滚。",
    "say.diff.interrupted_scan":
      "这一轮被打断过。打断之后发现的改动也列在这里，其中可能有不是它做的。",
    "say.diff.mixed_owner": "回退时分不清是谁改的，会逐项问你。",
    "say.diff.mixed_owner_file": "这段时间里还有别的代理或你自己在改，分不清是谁改的。",
    "say.diff.not_ended": "这一轮还在进行。",
    "say.diff.not_text": "这个文件不是文本，不能显示差异。",
    "say.diff.protected_path": "受保护的路径",
    "say.diff.scope_changed": "这两个时刻之间检查点的范围变过，有些出现与消失只是范围的变化。",
    "say.diff.truncated": "改动的路径太多，只列出最近的 2,000 条。",
    "say.diff.unattributed": "未归因到具体调用",
    "say.ev.agent_note":
      "你直接与子代理 {name} 说过话（{turns} 次）；它此后改了 {files_total} 个文件。",
    "say.ev.assurance_changed": "保证等级变了：从 {from_text} 到 {to_text}。",
    "say.ev.attempt_error_final": "请求模型出错，已放弃：{class_text}。",
    "say.ev.attempt_error_retry": "请求模型出错（{class_text}），{after_ms, duration} 后重试。",
    "say.ev.binding_closed_unavailable": "{executor} 不可用，已不再承接这个对话。",
    "say.ev.binding_opened": "由 {executor} 承接（{assurance_text}）。",
    "say.ev.binding_resumed": "接回了它原来的会话。",
    "say.ev.fork_origin": "从「{title}」分叉而来；以上是继承的历史。",
    "say.ev.fork_origin_gone": "从一个已删除的对话分叉而来；以上是继承的历史。",
    "say.ev.forked": "从这里分叉出了一个新对话。",
    "say.ev.job_ended": "后台作业结束：{reason_text}。",
    "say.ev.policy_set": "这个对话的策略改成了 {preset_text}。",
    "say.ev.profile_switched": "模型从 {from} 换成了 {to}；带不走的内容如下。",
    "say.ev.relocated": "对话从 {from} 搬到了 {to}。",
    "say.ev.relocated_carried": "带过来 {carried} 条路径，{left} 条留在原处。",
    "say.ev.step_failed": "这一步没能开始。",
    "say.ev.unknown": "发生了一件事（{event}）。",
    "say.ev.unknown_entry": "有一条本版本认不出的记录（{entry_kind}）。",
    "say.exe.acp.account":
      "由你自己安装、配置并登录的 {name} 运行，模型请求由它以它自己的方式发出。",
    "say.exe.acp.death_unknown": "它停下的那一刻在做的事结果不明。",
    "say.exe.acp.delegate_unverified": "能否委派：未经核实。",
    "say.exe.acp.limited": "通用 ACP agent：回退、插话、恢复等原生能力有缺口，做不到的入口会置灰。",
    "say.exe.acp.login_hint": "按这个 agent 自己的说明登录。",
    "say.exe.acp.mcp_unverified": "已交给 {name}；它有没有装上，Kraka 看不到。",
    "say.exe.acp.native_adapter": "Kraka 对 {product} 有原生的接入，能力更全。",
    "say.exe.acp.native_mode": "这是 {name} 自己的模式，它决定哪些动作来问你。",
    "say.exe.acp.no_interject": "这个 agent 不支持插话，你的话会在这一轮结束后发给它。",
    "say.exe.acp.no_once_option":
      "它没有提供“只这一次”的选项，Kraka 不替你选“总是允许”，已按拒绝送达。",
    "say.exe.acp.package_runner": "这个命令可能在每次启动时联网取包，版本可能悄悄变化。",
    "say.exe.acp.rewind_restart":
      "{name} 不能回退自己的对话，回退之后它从一个新会话开始，只带交接单。",
    "say.exe.acp.untrusted": "要先确认信任才能用：它读不读仓库里的配置，Kraka 管不了。",
    "say.exe.acp.usage_not_reported": "用量：{name} 不报告 token 数。",
    "say.exe.acp.version_self_reported": "版本由它自报。",
    "say.exe.claude_code.account": "用量计入你自己的 Claude 账号，规则以 Anthropic 为准。",
    "say.exe.claude_code.death_unknown":
      "它停下的那一刻在做的事结果不明：可能已完成、完成了一部分，或没有开始。",
    "say.exe.claude_code.login_hint": "在终端里运行 claude auth login 登录。",
    "say.exe.claude_code.reuses_rules": "它沿用你在 Claude Code 里已有的规则。",
    "say.exe.claude_code.sandbox_after_start": "这个 agent 的沙箱要到它启动之后才能确认。",
    "say.exe.claude_code.ungated":
      "不经 Kraka 的：它的钩子、插件、用户级的 MCP server、claude.ai 连接器。",
    "say.exe.claude_code.usage_partial": "由 Claude Code 报告，可能不含它自己的子代理与辅助调用。",
    "say.exe.codex.background_terminals":
      "这个 agent 可能留有它自己的后台进程，停止这一轮不会结束它们；关闭对话或空闲回收时一并结束。",
    "say.exe.codex.death_unknown":
      '它停下的那一刻在做的事结果不明：它给没结束的调用记的"中止"不区分没开始与做了一半。',
    "say.exe.codex.login_hint": "在终端里运行 codex login 登录。",
    "say.exe.codex.ungated": "不经 Kraka 的：它的规则文件与可信命令表、用户主目录里的钩子与插件。",
    "say.exe.installed_by_you": "由你自己安装并登录的 {executor} 运行",
    "say.exe.job_uncontrolled": "这个作业已不受 Kraka 控制",
    "say.exe.kernel.summary":
      "每次调用由 Kraka 判定，命令在 Kraka 的沙箱里运行，用量精确，上下文可以重建。",
    "say.exe.may_continue_itself": "它可能自行继续",
    "say.exe.mcp_unavailable": "MCP 不可用",
    "say.exe.opencode.codemode": "由 OpenCode 的脚本运行时执行，内部的调用不逐条显示。",
    "say.exe.opencode.death_unknown": "它停下的那一刻在做的事结果不明，它自己也不知道。",
    "say.exe.opencode.deny_batch": "同时在等的其余请求会一并作废",
    "say.exe.opencode.login_hint": "在 OpenCode 里为它的会话库登录，或在环境里提供 API key。",
    "say.exe.opencode.loopback_password": "OpenCode 的本机端口只靠一次性口令挡住同机的别的程序。",
    "say.exe.opencode.private_store":
      "Kraka 里的 OpenCode 使用独立的会话库：需要环境里的 API key，或对它单独登录一次。",
    "say.exe.opencode.repo_config_tools": "仓库的 OpenCode 配置可以改变它连接的工具服务。",
    "say.exe.opencode.ungated":
      "不经 Kraka 的：写文件之后它自动运行的格式化程序、它拉起的语言服务器、全局配置的 MCP server 与插件。",
    "say.exe.opencode.usage_partial":
      "由 OpenCode 报告，可能不含它的辅助调用；金额以供应商账单为准。",
    "say.exe.path_version": "{path}，版本 {version}",
    "say.exe.pi.account":
      "由你自己安装并登录的 Pi 运行，模型请求由 Pi 以你在 Pi 里的登录方式发出。",
    "say.exe.pi.death_unknown":
      '被打断的那一轮它可能没把结果写进自己的会话，接回之后模型看到的是"没有结果"的调用。',
    "say.exe.pi.extension_tool": "这个工具由 Pi 的扩展提供，批准后它做什么 Kraka 看不到。",
    "say.exe.pi.login_hint": "在 Pi 里输入 /login 登录。",
    "say.exe.pi.mcp_home_args": "在 Pi 上，以 ~/ 开头的参数按主目录读。",
    "say.exe.pi.repo_trust": "仓库里的 Pi 配置是否生效由 Pi 自己的项目信任决定。",
    "say.exe.pi.ungated":
      "不经 Kraka 的：你装的扩展（在同一个进程里，自己起的进程不过闸门）、子代理示例扩展另起的 Pi 进程、宿主直接执行命令的入口。",
    "say.exe.pi.unverified":
      "这个版本的 Pi 没有经 Kraka 验证：它不会来问你，只能用在选了完全放开的对话里，也不在未受信的工作区里打开。",
    "say.exe.unverified_version": "这个版本没有经 Kraka 验证，相应的能力先关着。",
    "say.exe.woke.other": "它自己接着做（起因：{wake}）",
    "say.exe.woke.restart": "它重启之后自己接着做",
    "say.exe.woke.shell": "它的后台命令做完了，它自己接着做",
    "say.exe.woke.subagent": "它的后台子代理做完了，它自己接着做",
    "say.exe.woke.unknown": "它自己开工了，Kraka 不知道起因",
    "say.exec.account": "账号",
    "say.exec.added": "手动添加",
    "say.exec.checked": "{when}检查过",
    "say.exec.checking": "正在检查",
    "say.exec.copied": "已复制",
    "say.exec.forget_body": "它会从模型菜单中消失，用过它的对话会保留记录，但无法继续使用它。",
    "say.exec.forget_title": "移除 {name}？",
    "say.exec.found": "自动发现",
    "say.exec.models": "{n} 个模型",
    "say.exec.none": "这台电脑上还没有找到执行器",
    "say.exec.none_ready": "还没有可用的执行器",
    "say.exec.program": "程序",
    "say.exec.signin.cancelled": "已取消登录",
    "say.exec.signin.code": "打开这个地址并输入代码",
    "say.exec.signin.done": "已登录",
    "say.exec.signin.expired": "登录已过期",
    "say.exec.signin.failed": "登录没有完成",
    "say.exec.signin.open": "打开这个地址并登录",
    "say.exec.signin.starting": "正在开始登录",
    "say.exec.signin.verifying": "正在确认登录",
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
    "say.exec.version": "版本",
    "say.export.masked_best_effort":
      "已遮盖 {n} 处疑似秘密；规则认不出的仍在其中；被遮盖的不一定都是秘密。",
    "say.export.v2_old_reader": "这个文件含子代理的对话，旧版本的 Kraka 读不了它。",
    "say.export.with_children": "连同 {n} 个子代理的对话一起导出。",
    "say.file.denied": "在拒读清单里",
    "say.file.ignored": "被忽略规则忽略",
    "say.file.lossy": "名字不是合法的 UTF-8，看得见、打不开",
    "say.file.no_redaction":
      "没有加进拒读清单的文件，任何权限的设备都读得到原文；要挡住某个文件，把它加进拒读清单。",
    "say.file.not_previewable": "这种文件不能预览",
    "say.file.open_remote_disabled":
      "这个文件在运行 Kraka 的那台机器上，这台设备打不开那里的编辑器。可以在 Kraka 里只读地预览，或复制路径。",
    "say.fork.files_now": "分叉之后文件是所选工作区现在的样子，不是分叉点那一刻的。",
    "say.fork.no_policy_grants": "分叉不带这个对话的策略与授权。",
    "say.frame.attention": "有对话在等你查看",
    "say.frame.navigation": "导航",
    "say.git.check_repo": "请看一眼仓库的现状。",
    "say.git.env_ignored": "登录环境里的 GIT_* 变量在 Kraka 的 git 操作里不生效。",
    "say.git.no_hooks": "经 Kraka 的提交、合并、推送不运行钩子：提交前的检查不会跑。",
    "say.git.no_signing": "经 Kraka 的提交不签名。",
    "say.git.setup_failed": "初始化命令失败了（{detail}）。",
    "say.git.setup_interrupted": "初始化命令在 Kraka 重启时还在跑，没有重跑。",
    "say.git.setup_running": "初始化命令正在运行；你的第一条输入会等它结束。",
    "say.git.setup_skipped.delegated": "委派建的 worktree 不运行初始化命令。",
    "say.git.setup_skipped.rebuilt": "重建时没有重跑初始化命令。",
    "say.git.setup_skipped.tier": "受限设备发起的，初始化命令没有运行。",
    "say.git.unavailable": "这台机器上没有可用的 git，这项功能不可用。",
    "say.git.worktree_from_commit": "从提交分出：没有提交的改动不带过去，子模块目录是空的。",
    "say.grant.conv_removed": "签发它的对话已删除，授权仍然有效。",
    "say.grant.expires_unused": "连续 {days} 天没有被用到就失效",
    "say.grant.expires_unused_at": "大约在 {at, time} 之后失效",
    "say.grant.last_used_approx": "上次使用（约）：{at, time}",
    "say.grant.min_assurance": "换到保证更弱的执行者时，这条授权不适用。",
    "say.grant.suspended": "在当前执行者上不生效",
    "say.handoff.agent_sandbox":
      "{name} 会在自己的沙箱里运行命令，Kraka 无法验证它实际执行了哪些限制。",
    "say.handoff.assurance_lower": "新执行者的保证比现在弱。",
    "say.handoff.card": "交接：从 {from} 到 {to}（{tier_text}，{mode_text}）",
    "say.handoff.children_continue": "还有 {n} 个子代理在工作。它们的回复会发给新执行器。",
    "say.handoff.delivery_pending":
      "上一次切换还在等你发消息。要换成别的执行器，可以先撤销上一次切换。",
    "say.handoff.estimate": "预计 {low}–{high} 个 token",
    "say.handoff.fewer_protections": "切换后，执行命令时的保护会减少。",
    "say.handoff.goes_with_next_input": "交接单会随你给它的下一条输入一起送达。",
    "say.handoff.inject_failed": "把历史写进它的原生会话没有成功。",
    "say.handoff.interrupt_first": "有一轮还在跑。先停下它，再交接？",
    "say.handoff.maybe_twice": "交接单可能送达了两次。",
    "say.handoff.note": "给 {name} 留句话（选填）",
    "say.handoff.notes_budget":
      "附言至多占这一档的三分之一（约 {max, tokens} token），现在约 {now, tokens}。",
    "say.handoff.package": "查看对话摘要",
    "say.handoff.preparing_summary": "正在准备对话摘要…",
    "say.handoff.proceed.task_unavailable":
      "照样交：它会先问你要做什么。也可以写一段附言说明任务。",
    "say.handoff.proceed.window_too_small":
      "照样交：交接单会占去它上下文窗口的一大块。也可以换一档小的、换窗口大的模型或缩短附言。",
    "say.handoff.quotes_masked": "不是你原话的引述已遮盖疑似秘密；你自己的原话按原样交出。",
    "say.handoff.remaining_jobs": "有 {n} 项工作可能还在后台运行，{name} 无法接管。",
    "say.handoff.reply_in_progress": "当前回复还没结束。你可以等它完成，也可以先停止回复，再切换。",
    "say.handoff.repo_hooks_now": "这个仓库此刻配置了这些钩子，在新执行者上不会运行：{hooks}",
    "say.handoff.size": "摘要长度",
    "say.handoff.switch_hint":
      "之前的消息和文件都还在。你发下一条消息时，{name} 会一起收到对话摘要。",
    "say.handoff.switch_pending": "下一条消息会连同对话摘要一起发给 {name}。",
    "say.handoff.switch_title": "切换到 {name}？",
    "say.handoff.tier_auto": "自动选了{tier_text}",
    "say.handoff.updated_summary": "对话刚有更新，请看一下最新的摘要，再决定是否切换。",
    "say.home.conversation": "这个版本还不显示对话的内容。",
    "say.home.navigation_hint": "需要你处理的对话会出现在这里。",
    "say.home.nothing": "没有对话",
    "say.home.title": "对话",
    "say.hook.not_boundary":
      "钩子按命令文本把关，不构成边界；失败时缺省放行，要拦就配置 on_failure: block。",
    "say.import.child_missing": "子对话没有随文件来。",
    "say.import.foreign_id": "来源环境的标识",
    "say.input.attachment_too_large": "单个附件至多 5 MiB。",
    "say.input.gave_up": "一直没能确认送达。请看看现状，需要的话重新发一条。",
    "say.input.interject_unsupported": "这个 agent 不支持插话，这句话会排到下一轮。",
    "say.input.invokes_skill": "这句话会调用技能 {name}",
    "say.input.outbox_confirm": "对话已有新的进展，仍要发送吗？",
    "say.input.outbox_pending": "尚未送达",
    "say.input.outbox_volatile": "没发出的输入存在这台设备上；清除浏览器或应用的数据会丢掉它们。",
    "say.input.sending": "发送中",
    "say.input.unconfirmed": "尚未确认送达",
    "say.interject.converted": "没来得及送达，已转成排队的输入",
    "say.interject.seen_late": "事后确认已被看到",
    "say.interject.unconfirmed_seen": "已送达，未确认是否被看到",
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
    "say.list.card.approvals": "{n} 条审批在等你",
    "say.list.card.created": "创建",
    "say.list.card.directory": "目录",
    "say.list.card.executor": "执行者",
    "say.list.card.policy": "策略",
    "say.list.card.questions": "{n} 条提问在等你",
    "say.list.card.unread": "有你还没看过的新内容",
    "say.list.card.worktree": "单独的 worktree",
    "say.list.count": "{n} 条对话",
    "say.list.decide": "等你决定",
    "say.list.failed": "没有做成：{reason}",
    "say.list.loading": "正在加载…",
    "say.list.mark.agents": "{n} 个子代理的发问还没回",
    "say.list.mark.archived": "已归档",
    "say.list.mark.damaged": "记录有损坏，不能再写入",
    "say.list.mark.frozen": "记录只读，不能再写入",
    "say.list.mark.imported": "导入的只读归档",
    "say.list.mark.jobs": "{n} 个后台作业在跑",
    "say.list.mark.missing": "目录不见了",
    "say.list.mark.queued": "{n} 条输入在排队",
    "say.list.mark.timers": "{n} 个定时在等",
    "say.list.no_match": "没有匹配的对话",
    "say.list.phrase_pair": "{first}，{next}",
    "say.list.pinned": "置顶",
    "say.list.project_in_use": "项目里还有对话",
    "say.list.remove.body": "删除之后它不再出现在列表里，不能恢复。",
    "say.list.remove.running": "正在进行的轮次会先被中断。",
    "say.list.remove.title": "删除这条对话？",
    "say.list.rename_project": "项目的名字",
    "say.list.rename_title": "对话的标题",
    "say.list.running": "正在运转",
    "say.list.search_label": "搜索对话",
    "say.list.signal.asks": "有对话在等你",
    "say.list.signal.busy": "有对话在进行",
    "say.list.signal.error": "有对话出了问题",
    "say.list.state.approval": "审批",
    "say.list.state.blocked": "受阻",
    "say.list.state.done": "完成",
    "say.list.state.failed": "失败",
    "say.list.state.held": "队列停住",
    "say.list.state.interrupted": "被打断",
    "say.list.state.question": "提问",
    "say.list.state.running": "在跑",
    "say.list.state.stopping": "停止中",
    "say.list.state.unbound": "无执行者",
    "say.list.state.waiting_agents": "等子代理",
    "say.list.untitled": "未命名的对话",
    "say.look.base_theme.kraka": "深邃的墨黑与霜白，带一抹月光色",
    "say.look.base_theme.neutral": "中性的石墨色，对比克制",
    "say.look.base_theme.paper": "温暖的表面，阅读用衬线",
    "say.look.base_theme.slate": "冷调的蓝灰色，边缘利落",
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
    "say.look.theme.kinds.base": "内置",
    "say.look.theme.kinds.saved": "已导入",
    "say.look.theme.kinds.tweakcn": "tweakcn 预设",
    "say.look.theme.name": "名称",
    "say.look.theme.no_match": "没有符合的主题。",
    "say.look.theme.remove_hint": "将从主题库中删除“{name}”。",
    "say.look.theme.remove_hint_current": "将从主题库中删除“{name}”，并改回默认主题。",
    "say.look.theme.remove_title": "删除主题？",
    "say.look.theme.rename_title": "重命名主题",
    "say.look.theme.search": "搜索主题",
    "say.look.theme.title": "主题",
    "say.look.transparency.advanced": "高级半透明设置",
    "say.look.transparency.advanced_hint.mac": "系统材质，以及窗口不活动时的表现。",
    "say.look.transparency.advanced_hint.other": "选择系统材质。",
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
    "say.look.transparency.description": "界面后面是什么，以及每个表面透出多少。",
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
    "say.look.typography.advanced_hint": "微调每个文字角色的字号、行高与字重。",
    "say.look.typography.code": 'const config = await load("settings.json")',
    "say.look.typography.code_font": "代码字体",
    "say.look.typography.code_font_hint": "代码、终端与技术数值。",
    "say.look.typography.content_font": "内容字体",
    "say.look.typography.content_font_hint": "消息与较长的阅读内容。",
    "say.look.typography.densities.comfortable": "舒适",
    "say.look.typography.densities.compact": "紧凑",
    "say.look.typography.density": "密度",
    "say.look.typography.density_hint": "控件与导航的间距。",
    "say.look.typography.description": "字体、字号与密度。",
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
    "say.look.typography.roles.subheading": "次级标题",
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
    "say.look.wallpaper.advanced_hint": "调整构图与色调。",
    "say.look.wallpaper.assignment": "壁纸用于",
    "say.look.wallpaper.blur": "图片模糊",
    "say.look.wallpaper.blur_hint": "柔化界面背后的细节。",
    "say.look.wallpaper.clear_hint": "将移除全部 {amount} 张图片。其他外观设置保持不变。",
    "say.look.wallpaper.clear_title": "清空壁纸库？",
    "say.look.wallpaper.description": "把你自己的图片与主题和窗口表面融合在一起。",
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
    "say.mcp.issuer_host": "授权服务器：{issuer_host}",
    "say.mcp.not_sandboxed":
      "它以你的权限运行，不在沙箱里；Kraka 看得到调用与结果，看不到它实际做了什么。",
    "say.mcp.ready_last": "最近一次连接成功",
    "say.mcp.redirect_uri":
      "重定向地址是 http://127.0.0.1:{port}/auth/callback；对方要求端口固定时，请设置 mcp.oauth_callback_port。",
    "say.mcp.tools_changed_grants": "这些变了的工具仍在用你此前给的授权：{grants}",
    "say.memory.untrusted": "记忆是模型写的，可能是读了不可信的内容之后写的；它不是规则。",
    "say.model.chat_only": "不支持工具调用：只能对话",
    "say.model.context_too_large": "装不进新模型的窗口，请先压缩。",
    "say.model.differs_from_preview": "实际与预览不同，带不走的内容以这里为准。",
    "say.model.effort_dropped": "新模型没有你选的思考强度，换过去之后用缺省档。",
    "say.model.listed_value": "端点报告：{value}",
    "say.model.plan_blocked": "历史里有内容带不到新模型。",
    "say.model.unverified": "这几项事实没有可靠的出处：{fields}",
    "say.model.user_facts": "部分事实由你声明",
    "say.new.no_project": "不挂项目：在一个新的临时目录里干",
    "say.new.nothing_available":
      "还没有可用的执行者：添加一份模型凭据，或安装并登录一个外部 agent。",
    "say.new.preselect_first_use": "按你已有的凭据与已安装的 agent",
    "say.new.preselect_last": "按你上次的选择",
    "say.new.restricted_executor": "受限设备不能用这个执行者新建对话：它没有可强制的沙箱。",
    "say.new.version_known_issues": "这个版本有已知的问题，部分功能已关掉。",
    "say.new.version_untested": "这个版本没有经 Kraka 验证，相应的功能先关掉了。",
    "say.notice.adapter.api_key_inject":
      "这份 API key 将进入该 agent 进程的环境，它及它启动的一切程序都读得到；订阅登录的令牌不会被交出；关闭在它下次启动时生效。",
    "say.notice.mcp.proxy":
      "到 HTTP 形态的 MCP server 及其授权服务器的连接将先经过这个代理；它看得到目标主机、流量的大小与时间，看不到加密之内的内容；本机上的 server 不经代理。",
    "say.notice.net.upstream_proxy":
      '沙箱里的命令与网页抓取将先经过这个代理；它看得到目标主机、流量的大小与时间与明文 http 的内容；经它出网时不在本机解析名字，"指向内网就拒绝"的检查不再起作用。',
    "say.notice.policy.default_preset":
      '这会改所有没有自己策略的项目与对话的缺省；选"完全放开"意味着不起沙箱、不询问。',
    "say.notice.provider.base_url":
      "对话的内容将发往这个地址；凭据只发往它登记时绑定的主机，主机不符时请求不会发出。",
    "say.notice.provider.extra_headers": "这些请求头是明文，会留在记录里且删不掉；不要放密钥。",
    "say.notice.provider.insecure_http":
      "对话的内容与凭据将不加密地经网络发往这个地址，沿途的设备都读得到；只对你自己掌控的网络里的推理服务打开；本机地址不需要它。",
    "say.notice.provider.proxy":
      "到这个供应商的连接将先经过这个代理；它看得到目标主机、流量的大小与时间，看不到加密之内的内容；端点是明文 http 时它看得到全部内容。",
    "say.notice.push.endpoint_hosts":
      "Kraka 会向这些主机后缀之下、由订阅设备给出的地址发请求；加进不是推送服务的后缀，等于让能订阅推送的设备指使 Kraka 去连它。",
    "say.notice.quota.agent_credential":
      "Kraka 将只读地读取这个 agent 的登录凭据，只用来查额度。这种用法不在该家条款许可之内，可能导致账号受限。Kraka 不保存、不刷新它，也不用于别的请求。",
    "say.notice.remote.enable":
      "打开之后 Kraka 会开始监听网络端口。能连上的设备仍要逐次证明身份；经第三方入口进来的设备最高只能是受限。",
    "say.notice.sandbox.widen":
      "这一项放宽沙箱：列出的目录可以不经询问地写、路径可以读、环境变量会进入命令、主机可以不经询问地连。允许一个主机，就是相信它不会成为外发的落点。",
    "say.notice.update.proxy":
      "检查与下载更新（含数据包）的连接将先经过这个代理；它看得到目标主机、流量的大小与时间，看不到加密之内的内容；更新是否可信只看签名，代理改不了它们。",
    "say.notify.blocked": "系统没有允许 Kraka 显示横幅，请在系统的通知设置中允许。",
    "say.notify.choice": "对话提醒",
    "say.notify.denied": "此页面的通知已被阻止。请在浏览器的网站设置中允许，或选择仅声音。",
    "say.notify.description": "你在看别处时，对话需要你的提醒。",
    "say.notify.hint": "对话需要你回复、完成或失败时提醒。",
    "say.notify.mode.banner": "横幅",
    "say.notify.mode.both": "横幅和声音",
    "say.notify.mode.off": "关闭",
    "say.notify.mode.sound": "仅声音",
    "say.notify.prev_crash": "Kraka 上次异常结束，有被打断的工作等你处理",
    "say.notify.test_body": "提醒会是这个样子。",
    "say.notify.title": "通知",
    "say.notify.turn_end.completed": "「{title}」这一轮完成了",
    "say.notify.turn_end.failed": "「{title}」这一轮失败了",
    "say.notify.turn_end.interrupted": "「{title}」这一轮被打断了",
    "say.notify.unsupported": "这里无法使用通知，仍可选择仅声音。",
    "say.notify.waiting": "「{title}」在等你回答",
    "say.obs.approvals.after_own_rules": "{executor} 先按它自己的规则判定，拿不准的才来问 Kraka。",
    "say.obs.approvals.emulated": "Kraka 靠注入的扩展拦它的工具，工具之外的动作 Kraka 看不到。",
    "say.obs.approvals.none": "它不会来问。",
    "say.obs.approvals.policy_engine": "每次调用都由 Kraka 判定。",
    "say.obs.approvals.sandbox_escapes": "{executor} 在它的沙箱里不问就做，越界才来问 Kraka。",
    "say.obs.assurance.gate": "批准后不受限制",
    "say.obs.assurance.none": "它不会来问",
    "say.obs.assurance.os_executor": "由该 agent 的沙箱限制，Kraka 无法验证",
    "say.obs.assurance.os_kraka": "由操作系统限制在工作区内",
    "say.obs.degraded": "已自动收紧：{items}",
    "say.obs.managed_worktree": "Kraka 建的 worktree",
    "say.obs.observed": "观察所得",
    "say.obs.observed_explain": "这是 Kraka 看到该 agent 报告的，可能不全，Kraka 无法核实。",
    "say.obs.policy_adjusted": "（已调整）",
    "say.obs.policy_unavailable":
      "这个对话的策略在这个执行者上做不到，轮次不会开始。请为这个对话选一个可用的策略，或换执行者。",
    "say.obs.shared_dir": "这个目录里还有别的对话在工作",
    "say.obs.unenforced.fs_scope": "文件范围在这个 agent 上只能对它来问的把关，管不住它没问的。",
    "say.obs.unenforced.net_mode": "网络范围在这个 agent 上只能对它来问的把关，管不住它没问的。",
    "say.obs.ungated_unknown": "这个 agent 的哪些动作不来问，Kraka 不知道。",
    "say.obs.unknown": "未知",
    "say.pair.claim_refused": "配对没有成功。请在已配对的设备上重新生成配对码。",
    "say.pair.code_mismatch": "输入的数字与新设备上显示的不一致，配对已作废。请重新发起。",
    "say.pair.ended.confirmed": "配对成功",
    "say.pair.ended.exhausted": "尝试次数过多",
    "say.pair.ended.expired": "已过期",
    "say.pair.ended.rejected": "已拒绝",
    "say.pair.no_camera": "这台设备没有摄像头，可以粘贴链接或输入配对码。",
    "say.pair.peer_unverified": "未经认证",
    "say.pair.sas_show": "在已配对的设备上输入这 6 位数字：{code}",
    "say.pair.state_waiting_claim": "等待新设备扫码或输入",
    "say.pair.state_waiting_you": "等待你确认",
    "say.pair.web.code": "请在主机上确认代码 {code}。",
    "say.pair.web.environment": "环境",
    "say.pair.web.identify": "请确认这是主机上显示的 Kraka，然后信任它。",
    "say.pair.web.key": "身份密钥",
    "say.pair.web.link": "配对链接",
    "say.pair.web.no_invite": "打开主机给出的配对链接，或者把它粘贴到这里。",
    "say.pair.web.request": "请主机允许这个浏览器接入。",
    "say.pair.web.step.approve": "在主机上批准",
    "say.pair.web.step.identify": "确认主机",
    "say.pair.web.step.request": "请求接入",
    "say.pair.web.stopped": "配对已暂停。准备好在主机上批准时再继续。",
    "say.pair.web.title": "把这个浏览器连接到 Kraka",
    "say.pair.withheld": "配对码已生成过，不能再次显示。请重新生成。",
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
    "say.park.call_not_started": "没有开始执行。",
    "say.park.call_start_unseen": "Kraka 没有看到它开始。",
    "say.park.call_started_unknown": "已开始执行，结果不明：可能已完成、完成了一部分，或没有开始。",
    "say.park.code_resumable":
      "被打断的脚本可以接着跑：已经有结果的调用不会重做，结果不明的不会被自动重做，要不要接着跑由模型决定。",
    "say.park.continue_explain":
      "开一个新的轮次：模型会被告知哪些调用结果不明，先核对再往下做。可以补一句话。",
    "say.park.continue_unavailable":
      "现在不能继续（已继续过、已回退、不是最后一轮、有轮次在跑，或没有执行者）。",
    "say.park.diff_is_evidence": "Kraka 不核实被打断的调用做到了哪一步；这份差异只是旁证。",
    "say.park.diff_pending": "正在比对此后工作区变了什么…",
    "say.park.failed_no_continue": "失败的轮次不能继续，可以重试或回退。",
    "say.park.jobs_ended": "随之结束的后台作业：{labels}",
    "say.park.no_auto": "Kraka 没有自动接着做，也没有重做任何事。",
    "say.park.queue_held": "排着的输入已停住，等你放行。",
    "say.park.retry_explain": "回退到这一轮之前，再发一次原来的输入。",
    "say.park.rewind_explain": "回退到这一轮之前，不再发。",
    "say.park.step_accepted": "模型的回复已经开始收到，没收完。",
    "say.park.step_not_sent": "请求没有发出。",
    "say.park.step_unknown": "请求可能已经发出，没有收到回复。",
    "say.park.subagents": "有 {n} 个子代理被打断；对主代理说话，或点开其中一个接着做。",
    "say.park.title_failed": "这一轮失败了",
    "say.park.title_interrupted": "这一轮被打断了：{reason_text}",
    "say.park.unknown_result": "结果不明",
    "say.park.waits_voided": "当时在等的 {n} 条审批或提问已作废。",
    "say.place.cleaned": "已清掉，下一轮开始之前在原处重建",
    "say.place.config_pending": "配置待确认",
    "say.place.dir": "目录 {name}",
    "say.place.primary": "主检出 {branch}",
    "say.place.worktree": "worktree {branch}",
    "say.plat.hint.arch": "这种处理器架构上没有沙箱。",
    "say.plat.hint.kernel_too_old": "内核低于 5.12：升级内核，或接受每条命令都询问。",
    "say.plat.hint.no_namespaces": "WSL1 不支持所需的隔离，请改用 WSL2。",
    "say.plat.hint.syscalls_blocked":
      "看起来在容器里运行，外层不许再建隔离。容器就是你要的边界时，可以把预设改成完全放开。",
    "say.plat.hint.userns_apparmor":
      "这个系统限制了普通程序创建用户命名空间。管理员可以为 Kraka 安装一份 AppArmor 配置。",
    "say.plat.hint.userns_disabled": "这个系统关闭了非特权的用户命名空间，由管理员决定是否打开。",
    "say.plat.linux.denial_maybe": "文件类的拒绝只能说可能由沙箱引起。",
    "say.plat.linux.placeholders":
      "有命令在跑时，工作区里会出现由 Kraka 建的空目录与至多三个内容为 {{}} 的文件，结束后消失。",
    "say.plat.macos.denyread_sockets":
      "只放开了拒读目录的一部分时，其下的套接字仍连不上；要连它，把整个拒读项放开并设为可写根。",
    "say.plat.macos.no_local_ports": "沙箱里的命令不能开本地端口。",
    "say.plat.macos.tls_trust": "一部分工具在沙箱里连不上 HTTPS，因为系统的证书校验服务被挡住了。",
    "say.plat.macos.tmp_sockets": "沙箱里的命令不能使用临时目录里的本机套接字。",
    "say.plat.macos.unsupported_in_sandbox":
      "这几类在沙箱里不可用：自带沙箱的程序、open 与 osascript、要拉起浏览器的登录、容器运行时、剪贴板、文件监视、经 SSH 的 git、签名与钥匙串的构建步骤。",
    "say.plat.sandbox_missing": "这台机器上没有可用的沙箱，每条命令都会询问。",
    "say.plat.windows.limits":
      "Windows 上的已知限制：工作区深处新建的仓库在下次扫描之前保护不全；名字解析这条低带宽的旁路没有堵；出口代理不在系统隔离里；安装目录在沙箱里可读可执行；有一处系统给的目录可写；整个注册表可读。",
    "say.plat.windows.no_sandbox": "此平台没有可用的沙箱，每条命令都会询问。",
    "say.poai.first_login":
      "You're using your ChatGPT plan：此应用里符合条件的请求将使用你的 ChatGPT 套餐，可以在 ChatGPT 的设置里管理。",
    "say.poai.using_plan": "Using ChatGPT plan",
    "say.policy.full_access_warn":
      "完全放开：不起沙箱、不询问；受保护的路径不起作用，要询问的命令规则变成拒绝。",
    "say.policy.preset.ask": "每个有副作用的动作都问，除非已有授权；批准的命令仍在沙箱里跑。",
    "say.policy.preset.full_access": "没有边界，不问。",
    "say.policy.preset.unattended": "不问；越界的一律拒绝。",
    "say.policy.preset.workspace_auto": "在沙箱里做什么都不问，越界才问。",
    "say.port.allow_any_request":
      "受限权限以上的设备都能经转发向它发任意请求，开发服务器会把它们当作来自本机。",
    "say.port.allow_port_not_program":
      "放行的是端口号，不是某个程序：之后换了监听的程序也照样放行。",
    "say.port.devserver_sandboxed": "缺省的策略下，沙箱里起的开发服务器预览不了。",
    "say.port.static_only": "网页上的预览只显示静态页面，页面里的脚本不会运行。",
    "say.power.description": "对话运行期间。",
    "say.power.keep_awake": "工作时保持唤醒",
    "say.power.keep_awake_hint":
      "有对话在运行且 Kraka 打开时，电脑不会进入睡眠。合上笔记本仍会睡眠。",
    "say.power.title": "电源",
    "say.progress.checkpoint": "正在为上一轮拍检查点（{files_done}/{files_total}）",
    "say.progress.compacting": "正在压缩上下文",
    "say.progress.quiet": "已有 {minutes} 分钟没有任何动静",
    "say.progress.retry_wait": "{seconds} 秒后重试（{class_text}）",
    "say.project.cleanup_note":
      "只清证明了没有改动、此刻没在用的 worktree。目录与 Kraka 起的分支会删掉，登记留着，用到时在原处重建。里面没有对话的同时注销。",
    "say.project.confirmed_digests": "确认过 {n} 份配置",
    "say.project.none": "未挂项目",
    "say.project.remove_body": "这个项目里的 {n} 条对话将被删除。磁盘上的文件不受影响。",
    "say.project.remove_confirm":
      "移除这个项目？它的工作区一起移除，不受管的目录留在磁盘上。Kraka 建的 worktree 证明了没有改动的删掉，其余留在磁盘上。项目的策略、设置、授权与确认过的配置不再起作用。",
    "say.project.remove_counting": "正在统计将被删除的对话…",
    "say.project.remove_title": "移除 {name}？",
    "say.project.rename_hint": "留空则使用文件夹名称",
    "say.project.scratch_delete":
      "这是临时目录里最后一条对话。删除之后目录空着就删掉，不空就留在磁盘上。",
    "say.project.scratch_note":
      "这条对话没有挂项目，在临时目录 {root} 里。转成项目之后它列在项目里，目录不动。",
    "say.push.notes":
      "通知只说有事等你，不带内容；iPhone 上要先添加到主屏幕；通知可能晚到或收不到；一件事只提醒一次。",
    "say.q.cut": "提问太长，只显示了一部分。",
    "say.q.unanswered_items": "这几问还没有回答：{items}",
    "say.q.undelivered": "回答没有送达",
    "say.queue.count": "排队 {n}",
    "say.queue.held": "队列停住了（{reason_text}），排着的输入不会自动开始。",
    "say.queue.held_new_input_runs": "你现在新发的输入会立即开始；停住之前排着的要等你放行。",
    "say.queue.paused": "已暂停",
    "say.quota.about": "各账号还剩多少额度，由执行者自己报告。",
    "say.quota.balance": "余额",
    "say.quota.failed": "读取失败",
    "say.quota.left": "{span}：剩 {percent}%",
    "say.quota.none": "没有账号报告额度",
    "say.quota.refresh": "刷新",
    "say.quota.remaining": "剩余额度",
    "say.quota.reported": "由对方报告",
    "say.quota.resets": "{when} 重置",
    "say.quota.risk": "这种查询不在该家条款许可之内，可能导致账号受限。",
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
    "say.rbk.agent_unaware": "它不知道文件已被回退，除非你告诉它。",
    "say.rbk.agents":
      "会一并撤销 {n} 个子代理在这个工作区里的改动（{paths} 条路径）；这些子代理会被脱开：{names}",
    "say.rbk.blocks_turns": "回退做完或撤销之前，会改文件的轮次不会开始。",
    "say.rbk.cancelled": "已取消",
    "say.rbk.class_clean": "会改回去",
    "say.rbk.class_conflict": "你后来改过，不动，要你决定",
    "say.rbk.class_mixed": "分不清是不是别人改的，要你确认",
    "say.rbk.class_uncovered": "做不了：{why_text}",
    "say.rbk.copy_name": "另存为 {copy_path}",
    "say.rbk.coverage_gap": "这几轮里没被记录的改动回不去，会留在原地。",
    "say.rbk.db_reset_check": "若当时有未完成的回退，它的记录已丢失，请核对工作区。",
    "say.rbk.done": "回退做完了。",
    "say.rbk.done_conflicts": "回退做完了，有 {n} 处要你决定。",
    "say.rbk.gap": "{turn}：有一步没有被记录（{why_text}）",
    "say.rbk.git_untouched": "回退不动 git 的状态（提交、分支）。",
    "say.rbk.not_covered":
      "检查点里没有：被整体忽略的目录、超过上限的大文件、工作区之外的改动、git 自身的状态。",
    "say.rbk.nothing": "没有要回退的改动。",
    "say.rbk.separate_copy": "子代理 {name} 在它自己的副本（分支 {branch}）里的改动没有动。",
    "say.rbk.stalled": "回退没有做完：{reason_text}",
    "say.rbk.stalled_restart": "Kraka 重启时它还没做完",
    "say.rbk.turns": "会撤销这些轮次的改动：{turns}",
    "say.rbk.warn.baseline_not_ready": "基线还没建成：命令与外部 agent 的改动不在记录里。",
    "say.rbk.warn.coverage_gap": "有几轮的改动没被完整记录。",
    "say.rbk.warn.deps_manifest_touched":
      "动到了依赖清单或锁文件：被忽略的依赖目录可能与代码不一致。",
    "say.rbk.warn.git_state_not_restored":
      "那一刻的提交或分支与现在不同：回退不动 git 自身的状态。",
    "say.rbk.warn.interrupted_paths": "有重启打断之后补扫记下的路径，要逐项确认。",
    "say.rbk.warn.other_writers": "这个目录里还有别的对话在工作，或有分不清归属的路径。",
    "say.rbk.warn.scope_differs":
      "目标检查点的范围与现在不同（属于别的工作区，或其间重建过基线）。",
    "say.rbk.warn.separate_copies": "有子代理在自己的副本里做事，它们的改动不在这次回退里。",
    "say.rbk.warn.subagent_changes": "计划里有子代理改过的路径。",
    "say.rbk.warn.uncovered_paths": "有的路径做不了。",
    "say.rbk.warn.unknown": "注意：{w}",
    "say.rbk.warn.workspace_busy": "此刻有轮次或作业在跑，现在应用会被拒绝。",
    "say.rbk.workspace_confirm":
      "这会把整个工作区回到那一刻，包括这个目录里所有对话与你自己的改动。",
    "say.recent.adding": "发送时添加",
    "say.recent.title": "最近的文件夹",
    "say.redact.copies": "同样的文字在这些地方还各有一份，可以一并删除：{places}",
    "say.redact.forks_keep_summary": "分叉里这段内容同样不再出现，但分叉里已有的摘要可能含有它。",
    "say.redact.handoffs": "这些交接单里也有它，它们不随之改变。",
    "say.redact.not_everywhere":
      "同样的内容若还出现在压缩摘要、交接单或模型后来的话里，不随之消失。",
    "say.relocate.agent_handoff":
      "{executor} 的会话带不到另一个目录，搬过去要经交接单，下面是带不走的东西。",
    "say.relocate.boundary":
      "搬是对话回退的边界。此后回退、重试、编辑并重发都到不了搬之前的轮次，要回去就从那一轮分叉。",
    "say.relocate.carried": "会带走 {n} 条路径",
    "say.relocate.carry_option": "带走这条对话还没提交的改动",
    "say.relocate.children": "一起搬的子代理：{names}",
    "say.relocate.children_stay": "留在自己 worktree 里的子代理：{names}",
    "say.relocate.files_stay": "文件不会自己跟过去，除非选了带走改动。被忽略的文件选了也不带。",
    "say.relocate.interrupt_first": "有一轮还在跑。先停下它，再搬？",
    "say.relocate.kernel_lossless": "自建内核接着用同一份记录，上下文不丢。",
    "say.relocate.left": "{n} 条路径留在原处",
    "say.relocate.no_target": "这个项目没有别的工作区可去。",
    "say.remote.daemon_cert": "给桌面与命令行客户端用；浏览器不认它的证书。",
    "say.remote.listening_cert_issue": "在监听，但证书要处理。",
    "say.remote.secret_via_third_party":
      "这条连接经第三方，它看得到你输入的密钥。建议在运行 Kraka 的电脑上输入。",
    "say.remote.termination_is_declaration": "加密在哪里解开是你的声明，Kraka 核实不了。",
    "say.remote.third_party":
      "它看得到对话内容，并能在受限权限之内冒充你的设备。经它进来的设备最高只能是受限。",
    "say.remote.wildcard": "这台机器连上的每个网络里，这个端口都开着。",
    "say.repo.ahead": "{n} 个待推送",
    "say.repo.barrier.detached": "当前不在任何分支上，切到一个分支后才能提交。",
    "say.repo.barrier.none": "这个目录不是 git 仓库。",
    "say.repo.barrier.shared": "这个对话在主检出上工作，要从这里提交需要独立的 worktree。",
    "say.repo.base_search": "搜索分支",
    "say.repo.branch_busy": "回复结束后才能切换分支",
    "say.repo.branch_current": "当前",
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
    "say.repo.empty.branch": "这个分支还没有改动",
    "say.repo.empty.round": "最近一轮没有改动文件",
    "say.repo.empty.working": "没有未提交的改动",
    "say.repo.files": "{n} 个文件",
    "say.repo.heading.branch": "本分支的改动",
    "say.repo.heading.round": "最近一轮的改动",
    "say.repo.heading.working": "未提交的改动",
    "say.repo.link_placeholder": "粘贴拉取请求的链接或编号",
    "say.repo.message": "提交说明",
    "say.repo.no_branches": "没有匹配的分支",
    "say.repo.no_checks": "没有检查",
    "say.repo.no_pulls": "这个对话还没有关联拉取请求",
    "say.repo.none": "没有",
    "say.repo.panel": "仓库",
    "say.repo.pr_body": "描述（选填）",
    "say.repo.pr_title": "拉取请求标题",
    "say.repo.publish_failed": "发布失败",
    "say.repo.publishing": "正在发布…",
    "say.repo.pull.closed": "已关闭",
    "say.repo.pull.draft": "草稿",
    "say.repo.pull.merged": "已合并",
    "say.repo.pull.open": "已打开",
    "say.repo.pull.unknown": "状态未知",
    "say.repo.scope.branch": "本分支",
    "say.repo.scope.round": "最近一轮",
    "say.repo.scope.working": "未提交",
    "say.repo.scope_base": "相对于 {base}",
    "say.repo.selected": "已选 {n}/{total}",
    "say.repo.signal.behind": "落后 {n}",
    "say.repo.signal.dirty": "{n} 处改动",
    "say.repo.signal.idle": "仓库",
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
    "say.review.card": "评审意见（{n} 条）",
    "say.review.choose_conv": "这些路径被几个对话改过，评审意见发给哪个对话？",
    "say.review.draft_local": "评审意见的草稿只存在这台设备上。",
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
    "say.search.lagging": "最近的内容可能还搜不到。",
    "say.sec.admins": "这台机器的管理员与能接触到它的人不在保护范围之内。",
    "say.sec.daemon_compromised": "Kraka 后台若被攻破，你的凭据、对话与批准动作的权力会一起失去。",
    "say.sec.data_unencrypted": "数据目录不加密。不要把它放在会同步或备份到别处的位置。",
    "say.sec.injection": "Kraka 识别不了内容里夹带的指令，外来内容的标注只是提示。",
    "say.sec.same_user":
      "以同一个系统用户运行的其他程序能读写 Kraka 的数据，也能以你的身份使用 Kraka。",
    "say.set.conversation_ops":
      "关掉之后，代理不能列出、读、提交输入给或新建顶层对话；已经新建的对话照旧在。",
    "say.set.devices": "能够连接到这个环境的浏览器和电脑。",
    "say.set.executors": "这个环境可以运行的编程代理。",
    "say.set.general": "适用于整个 Kraka 的设置。",
    "say.set.ignored_small_files":
      "被忽略的小文件（如 .env）会被复制进 Kraka 的数据目录，作为检查点的一部分。相关设置：checkpoint.include_ignored_files、workspace.ignored_file_max_bytes。",
    "say.set.looks_like_secret": "这个值看起来像密钥。设置会永久留在记录里、删不掉，确定要保存吗？",
    "say.set.net_local_services":
      "要让沙箱里的命令连本机或内网的服务，请签发一条写明主机与端口的授权。",
    "say.set.notice_text_missing": "这个版本的界面缺少这项设置的说明，暂不能改离缺省值。",
    "say.set.page.about": "关于",
    "say.set.page.appearance": "外观",
    "say.set.page.devices": "设备",
    "say.set.page.executors": "执行器",
    "say.set.page.general": "通用",
    "say.set.page.keys": "快捷键",
    "say.set.page.usage": "用量",
    "say.set.pi_user_extensions":
      "关掉之后，Pi 只加载内建扩展与 Kraka 的扩展：你的扩展里的模型供应方、工具与命令都不在了，换来的是闸门之外的动作、另起的进程、改参数这几类不再发生。",
    "say.set.quit": "退出时仍有对话在运行",
    "say.set.quit.ask": "询问",
    "say.set.quit.keep": "让它们继续运行",
    "say.set.quit.stop": "停下它们",
    "say.set.region": "语言与时间",
    "say.set.region_description": "界面使用的语言，以及时间的写法。",
    "say.set.running_default": "此刻按缺省值运行",
    "say.set.sandbox_item_ignored": "这一项被忽略了",
    "say.set.save_error": "无法保存更改，请重试。",
    "say.set.search": "搜索设置",
    "say.set.search_none": "没有匹配的设置。",
    "say.set.timers_max_pending": "设成 0 等于关掉定时：代理不能再定到点叫起自己的时刻。",
    "say.set.title": "设置",
    "say.set.tool_mode": "工具模式",
    "say.set.tool_mode_auto": "按模型自动",
    "say.set.tool_mode_auto_explain": "用每个模型的档案定的模式。",
    "say.set.tool_mode_cache_miss":
      "改了之后，下一轮开头要重新声明工具，那一个请求用不上提示缓存。",
    "say.set.tool_mode_code_only_explain":
      "只直接声明脚本、提问、技能、委派与对子代理说，其余的工具都在脚本里调用。",
    "say.set.tool_mode_direct_explain":
      "模型直接调用工具，不写脚本；没有直接声明的工具经查找后按名字调用。",
    "say.set.tool_mode_kernel_only": "只对自建内核起作用，外部 agent 不受影响。",
    "say.set.tool_mode_mixed_explain": "模型可以直接调用工具，也可以写脚本调用工具。",
    "say.set.tool_mode_next_turn": "从下一轮起生效，正在跑的一轮照旧。",
    "say.set.windows_isolation_off": "系统隔离已关闭：每条命令都会询问。",
    "say.share.future_content": "到期之前这个对话里将出现的内容，对方同样看得到。",
    "say.share.link_once": "链接只显示这一次。",
    "say.share.not_redacted": "内容不自动脱敏，对话里出现过的秘密对方都看得到。",
    "say.share.reach": "对方要够得着你的 Kraka。",
    "say.share.scan_best_effort": "扫描是尽力而为的模式匹配：没有发现不等于没有秘密。",
    "say.share.scan_failed": "扫描没能完成：这一次没有列出疑似秘密的位置。内容不会自动遮盖。",
    "say.share.subagents_hidden": "子代理的对话不会分享，对方只看得到主对话里卡片上的摘要。",
    "say.share.third_party_sees": "经第三方入口打开时，那个第三方同样看得到这个对话。",
    "say.share.until_opened": "还没被打开的链接撑不过 Kraka 的重启或升级，要重新生成。",
    "say.share.viewer_banner": "你在看一个只读分享：只能看这一个对话。",
    "say.start.base": "基于 {name}",
    "say.start.build_in": "想在 {project} 里做点什么？",
    "say.start.executors": "执行者",
    "say.start.in_use": "{n} 个对话在用",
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
    "say.term.close_ends_all": "关闭终端会结束它起的一切，含转入后台的；Kraka 重启与升级时也一样。",
    "say.term.kraka_unavailable": "这个终端被远程设备用过，Kraka 命令在这里不可用。",
    "say.term.reopened":
      "会话已重开：Kraka 重启之后屏幕从快照恢复，里面的程序已经结束，在原目录重开了 shell。",
    "say.term.resize_differs": "改了尺寸之后，旧的内容在别的设备上可能显示得不同。",
    "say.term.scrollback": "Kraka 一侧缺省只保留两三千行回滚。",
    "say.term.windows_limits":
      "Windows 上：输出经控制台重新编码，改尺寸之后可能出现重复的行，也取不到当前目录。",
    "say.threads.archived": "已归档",
    "say.threads.archived_empty": "没有已归档的对话",
    "say.threads.badge.answer": "待回答",
    "say.threads.badge.approval": "待审批",
    "say.threads.badge.check": "完成",
    "say.threads.badge.failure": "失败",
    "say.threads.badge.plan": "计划",
    "say.threads.badge.preparation": "准备中",
    "say.threads.badge.quota": "受限",
    "say.threads.badge.unknown": "状态不明",
    "say.threads.badge.wait": "等待中",
    "say.threads.badge.work": "工作中",
    "say.threads.card.branch": "分支",
    "say.threads.card.project": "项目",
    "say.threads.clear": "没有等你处理的",
    "say.threads.clear_working": "还有 {n} 个在工作，需要你或做完时会回到这里。",
    "say.threads.partial": "还有环境没有答复，结果可能不全。",
    "say.threads.reason.busy": "工作中或等待审批时不能稍后处理",
    "say.threads.reason.outdated": "这个环境需要更新才能做这项操作",
    "say.threads.reason.permission": "需要在这个对话里发送的权限",
    "say.threads.rounds": "{n} 轮进行中",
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
    "say.tier.capped_by_entry": "这台设备最高只能是受限（网页设备，或经第三方入口连接）。",
    "say.tier.conv_not_enforced_assurance":
      "这个对话的执行者没有可强制的沙箱，受限设备不能驱动它。",
    "say.tier.conv_not_enforced_full_access": "这个对话是完全放开的，受限设备不能驱动它。",
    "say.tier.need_full": "需要全权",
    "say.tier.need_local": "须在运行 Kraka 的那台电脑上做",
    "say.tier.need_restricted": "需要受限或更高的权限",
    "say.tier.worktree_dirty": "有没提交的改动，受限设备不能删除它。",
    "say.time.at": "{at, time}",
    "say.time.days": "{n}d",
    "say.time.hours": "{n}h",
    "say.time.minutes": "{n}m",
    "say.time.now": "刚刚",
    "say.tl.agent_says": "该 agent 的说法",
    "say.tl.anomaly": "这一项不合自建内核必须守的规则（不表示该 agent 有恶意）：{rules}",
    "say.tl.answer_placeholder": "输入你的回答",
    "say.tl.arguments": "参数",
    "say.tl.attachment": "{name} · {size}",
    "say.tl.batch": "{verb} · {n} 次调用",
    "say.tl.blob_gone": "这段内容已被删除或清理，取不回来了。",
    "say.tl.blob_hash_mismatch": "取回的内容校验不对，没有显示。",
    "say.tl.callout.caution": "注意",
    "say.tl.callout.danger": "危险",
    "say.tl.callout.details": "详情",
    "say.tl.callout.important": "重要",
    "say.tl.callout.info": "信息",
    "say.tl.callout.note": "备注",
    "say.tl.callout.tip": "提示",
    "say.tl.callout.warning": "警告",
    "say.tl.cause.agent_input": "来自{title}这条对话里的代理",
    "say.tl.cause.agent_input_deleted": "来自一条已删除的对话里的代理",
    "say.tl.cause.compact": "压缩上下文",
    "say.tl.cause.continue": "继续被打断的那一轮",
    "say.tl.cause.fork_input": "分叉时的输入",
    "say.tl.cause.from_parent_agent": "来自主对话的代理",
    "say.tl.cause.from_you_at": "来自你，在主对话里 @",
    "say.tl.cause.interject_overflow": "来自没来得及送达的插话",
    "say.tl.cause.job_ended": "后台作业「{label}」结束，自动开了一轮",
    "say.tl.cause.model_switch": "换模型：{model}",
    "say.tl.cause.spontaneous": "该 agent 报告结束之后又自己开工了",
    "say.tl.cause.subagent_reply": "子代理 {name} 回话了",
    "say.tl.cause.timer": "这个对话自己设的定时到点了。{note}",
    "say.tl.cause.unknown": "系统开的一轮（{kind}）",
    "say.tl.changed_files": "改了 {n} 个文件",
    "say.tl.child.cancelled": "已停止",
    "say.tl.child.completed": "已完成",
    "say.tl.child.failed": "失败",
    "say.tl.child.queued": "排队中",
    "say.tl.child.waiting": "等你批准",
    "say.tl.child.working": "工作中",
    "say.tl.code": "代码",
    "say.tl.compacted_kernel":
      "较早的历史已压缩成摘要（{trigger_text}，腾出约 {freed, tokens} token）",
    "say.tl.compacted_observed": "它在这里压缩过上下文；此后它还记得什么，Kraka 不知道。",
    "say.tl.composing": "正在写对 {name} 的调用",
    "say.tl.context_note": "加进上下文：{label_text}（{bytes, bytes}）",
    "say.tl.copied": "已复制",
    "say.tl.copy": "复制",
    "say.tl.delegation_note": "委派时给它的说明",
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
    "say.tl.editing_queued": "正在输入框里编辑",
    "say.tl.elapsed": "用时 {time}",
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
    "say.tl.fallback_english": "英文原文",
    "say.tl.fresh": "新会话",
    "say.tl.from_restricted_device": "来自受限设备",
    "say.tl.hook": "钩子 {hook_id}（{event}）：{effect_text}，{duration_ms, duration}",
    "say.tl.image": "图片",
    "say.tl.image_blocked": "没有加载图片：{url}",
    "say.tl.inherited_block": "继承的历史",
    "say.tl.inherited_turns": "{n} 个继承的轮次",
    "say.tl.inspect_approximate": "当时的档案已不可精确重建，下面是按现在的数据解析的近似。",
    "say.tl.inspect_current": "当时的档案快照不在了，按现在的数据重建，摘要一致。",
    "say.tl.inspect_external": "这个 agent 不暴露它发给模型的内容。",
    "say.tl.inspect_mismatch": "重建的请求与当时记下的摘要对不上，只能近似。",
    "say.tl.label": "对话",
    "say.tl.late": "这一轮结束之后才到",
    "say.tl.link_blocked": "这个链接打不开：{url}",
    "say.tl.loading": "正在加载…",
    "say.tl.loading_older": "正在加载更早的轮次…",
    "say.tl.malformed": "内容格式不对",
    "say.tl.mark.cleared": "已清空上下文",
    "say.tl.mark.compact_failed": "压缩上下文失败",
    "say.tl.mark.compacted": "已压缩上下文",
    "say.tl.mark.compacting": "正在压缩上下文",
    "say.tl.mark.forked": "从另一个对话分叉而来",
    "say.tl.mark.switched": "已切换到 {name}",
    "say.tl.milliseconds": "{n} 毫秒",
    "say.tl.minutes_seconds": "{m} 分 {s} 秒",
    "say.tl.more_files": "还有 {n} 个文件",
    "say.tl.more_work": "另外 {n} 项",
    "say.tl.native_subagent": "{executor} 自己的子代理：能看，不能进去说话，也不能单独停下",
    "say.tl.no_output": "没有输出",
    "say.tl.not_in_context": "已不在模型的上下文里",
    "say.tl.note_back": "回到第 {n} 处引用",
    "say.tl.note_ref": "脚注 {n}",
    "say.tl.notes": "脚注",
    "say.tl.observed": "从 agent 观察所得",
    "say.tl.opaque": "一段 {bytes, bytes} 的不可读内容（{native_kind}）",
    "say.tl.opaque_unknown_size": "一段大小未知的不可读内容（{native_kind}）",
    "say.tl.output": "输出",
    "say.tl.pending_above": "上面有等你处理的事",
    "say.tl.pending_below": "下面有等你处理的事",
    "say.tl.plan_progress": "任务 {done}/{total}",
    "say.tl.queued": "排队中",
    "say.tl.reasoning_hidden": "推理未提供，有 {opaque_bytes, bytes} 的不透明内容",
    "say.tl.redacted": "此内容已删除",
    "say.tl.refusal": "模型拒绝了",
    "say.tl.request.answered": "已回答",
    "say.tl.request.approved": "已批准",
    "say.tl.request.command": "运行命令",
    "say.tl.request.declined": "已拒绝",
    "say.tl.request.expired": "已不需要",
    "say.tl.request.file": "修改文件",
    "say.tl.request.other": "使用工具",
    "say.tl.request.secret": "代理需要一个密钥",
    "say.tl.request.secret_saved": "已安全保存",
    "say.tl.result": "结果",
    "say.tl.revert_body": "这一轮对话会被移除，消息回到输入框。",
    "say.tl.revert_files_hint": "这之后对文件的改动也会被撤销",
    "say.tl.revert_title": "从这里编辑？",
    "say.tl.revert_turns": "这一轮和之后的 {n} 轮对话会被移除，消息回到输入框。",
    "say.tl.rewind": "回退到这一轮之前（撤下 {turns} 轮）",
    "say.tl.rewind_conflicts": "文件回退有冲突，请到回退面板处理。",
    "say.tl.rewind_native_failed":
      "原生会话未能回退。可以在下一条输入时另起原生会话，或撤销文件回退。",
    "say.tl.rewind_native_restart": "它的原生会话将在下一条输入时另起。",
    "say.tl.rewound_turns": "已回退的 {n} 轮",
    "say.tl.saving_previous_turn": "正在保存上一轮的文件",
    "say.tl.seconds": "{n} 秒",
    "say.tl.sending": "发送中",
    "say.tl.show_less": "收起",
    "say.tl.show_more": "展开全文",
    "say.tl.skipped_entries": "有 {n} 条本版本认不出的记录没有显示。",
    "say.tl.sources": "来源",
    "say.tl.start": "对话从这里开始。",
    "say.tl.steer": "引导",
    "say.tl.steer_pending": "引导 · 等待读取",
    "say.tl.steps": "{n} 个步骤",
    "say.tl.steps_denied": "{n} 个被拒绝",
    "say.tl.steps_failed": "{n} 个失败",
    "say.tl.steps_files": "改动 {n} 个文件",
    "say.tl.steps_unapproved": "{n} 个未经批准就运行",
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
    "say.tl.superseded": "已重试，这一次的内容没有被采用",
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
    "say.tl.turn_actions": "这一轮的操作",
    "say.tl.unfinished": "未完成",
    "say.tl.unreadable": "部分内容读不到了",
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
    "say.tool.assurance_derived": "按该 agent 声明的沙箱推断，Kraka 没有看到这一次执行的证据。",
    "say.tool.authz_approval": "你批准的",
    "say.tool.authz_executor_self": "由该 agent 自行放行",
    "say.tool.authz_grant": "凭已有的授权",
    "say.tool.authz_policy": "策略允许",
    "say.tool.authz_sandbox": "在沙箱之内，不需要问",
    "say.tool.background": "后台运行",
    "say.tool.code_call_not_redone": '没有重做：脚本收到的是"被打断"，要不要再做由脚本决定。',
    "say.tool.code_call_not_started": '上次没有开始。脚本若再发出它，它在"这次的调用"里。',
    "say.tool.code_call_reused": "沿用这个结果，没有重新执行",
    "say.tool.code_calls_before": "上次的调用",
    "say.tool.code_calls_now": "这次的调用",
    "say.tool.code_model_sees_output": "模型只看到这段脚本打印的输出，看不到下面这些调用。",
    "say.tool.code_resumed": "这段脚本已被接着跑",
    "say.tool.code_resumes": "接着跑上一段脚本",
    "say.tool.denied": "被拒绝：{why_text}",
    "say.tool.diff_is_preview": "预览（提出请求那一刻的）",
    "say.tool.file_changed_elsewhere": "文件在别处被改过，没有写。",
    "say.tool.file_not_read": "文件还没被完整读过，没有写。",
    "say.tool.files_more": "共改了 {files_count} 个文件，这里只列出一部分",
    "say.tool.hosted_by_provider": "由模型供应商执行",
    "say.tool.hosted_net_note": "由模型供应商执行，不受本机网络策略约束。",
    "say.tool.ignored_result": "重复的结果，未生效",
    "say.tool.incomplete": "没有写完：它不是一次调用，没有执行。",
    "say.tool.input_cut": "参数太长，只显示了一部分",
    "say.tool.input_invalid": "参数不合规定，没有执行",
    "say.tool.no_live_output": "这个 agent 在工具结束前不给输出。",
    "say.tool.no_preview": "没有预览",
    "say.tool.not_a_call": "不是一次完整的调用，没有执行。",
    "say.tool.output_skipped": "中间跳过了 {bytes, bytes} 的输出（完整输出在结束后可看）",
    "say.tool.output_truncated": "输出被截断，完整的有 {total_bytes, bytes}",
    "say.tool.patch_partial": "补丁只应用了一部分",
    "say.tool.plan_rejected": "计划没有通过，仍在计划模式。",
    "say.tool.result_cancelled": "没有开始就取消了",
    "say.tool.result_timeout": "超时",
    "say.tool.result_unknown": "被打断，结果不明：可能已完成、完成了一部分，或没有开始。",
    "say.tool.skipped_denied": "有 {n} 项因拒读清单没有列出",
    "say.tool.unapproved": "未获批准即执行",
    "say.tool.via_library": "经工具库调用",
    "say.trust.banner_project_changed":
      "这个工作区的配置与本项目确认过的都不同，确认之前同样不读。",
    "say.trust.banner_project_untrusted":
      '这个项目的配置你还没确认过。Kraka 不读其中的任何配置，不能被约束为"也不读"的执行者不在这里启动。',
    "say.trust.cannot.agent_reads_later": "外部 agent 什么时候读它的配置，Kraka 观察不到。",
    "say.trust.cannot.non_config_text": '源码、文档、网页里的"指示"不归信任管。',
    "say.trust.cannot.programs_not_in_digest":
      "钩子与 MCP 运行的程序不都在确认的范围里：make lint 执行的是 Makefile 与它调用的一切；npx -y … 每次启动都可能从网络取到新的代码。",
    "say.trust.cannot.symlinks": "指向仓库之外的符号链接，目标的内容不在确认的范围里。",
    "say.trust.cannot.unlisted_paths":
      "某个执行者读的配置不在 Kraka 的清单里时，它变了不会要求重新确认。",
    "say.trust.compared_with": "下面是与本项目确认过的 {total} 份里最接近的一份相比的差别。",
    "say.trust.diff_added": "新增",
    "say.trust.diff_changed": "内容变了",
    "say.trust.diff_removed": "删除",
    "say.trust.hooks_unrestricted": "这台机器没有沙箱：这个仓库的钩子会以你的全部权限运行。",
    "say.trust.mcp_unsandboxed":
      "MCP server 不在任何沙箱里；信任就是同意 Kraka 以后自动运行其中的命令。",
    "say.trust.memory_untrusted": "指令文件与记忆是不可信内容进入上下文的入口。",
    "say.trust.no_comparable": "没有可比较的确认过的清单，下面是全部。",
    "say.trust.project_scope": "确认之后，本项目里配置与这一份相同的工作区都受信。",
    "say.trust.skipped_this_turn": "本轮未加载仓库配置",
    "say.trust.tool_descriptions": "server 给出的工具描述会进入模型的上下文，是注入的入口。",
    "say.trust.what_you_trust": "信任的是配置：上面列出的每一项将会生效；代码仍只在沙箱里运行。",
    "say.turn.agent_working_unseen": "它的原生轮次开着，Kraka 看不到它此刻在做什么",
    "say.turn.plan_mode_agent":
      "这是该 agent 自己的计划模式，Kraka 看不到它在其中怎样做。它请求离开计划时，Kraka 把请求交给你批准。",
    "say.turn.ref": "{time} 的那一轮（「{first_line}」）",
    "say.turn.stop_sending": "正在发出停止…",
    "say.turn.stop_unconfirmed": "未能确认停止：它的进程可能还在做事。",
    "say.turn.stopping": "已要求停下，尚未确认",
    "say.upg.irreversible": "这次升级提交之后，现在这个版本就再也打不开这份数据了。",
    "say.upg.rolled_back": "升级没有成功，已回到上一版：{reason}",
    "say.upg.will_interrupt": "会打断 {turns} 个正在进行的轮次、重开 {terminals} 个终端。",
    "say.usage.api_estimate": "按 API 价格估算",
    "say.usage.at_least": "至少 {n}",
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
    "say.usage.cost_estimate": "估算",
    "say.usage.cost_partial": "金额不含订阅用量、没有价格的模型与超出基础计价档的请求。",
    "say.usage.cost_reported_by": "由 {executor} 报告的金额",
    "say.usage.deleted_conv": "已删除的对话",
    "say.usage.estimated": "估算，可能偏低",
    "say.usage.failed": "用量读取失败。",
    "say.usage.kept_after_delete": "用量的明细保留 {days} 天。",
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
    "say.usage.not_reported": "{executor} 没有报告这一轮的用量",
    "say.usage.pending": "用量还在等最终报告",
    "say.usage.period.day": "24 小时",
    "say.usage.period.label": "时间范围",
    "say.usage.period.month": "30 天",
    "say.usage.period.quarter": "90 天",
    "say.usage.period.week": "7 天",
    "say.usage.reported_by": "由 {executor} 报告",
    "say.usage.share_cost": "占费用 {share}",
    "say.usage.share_tokens": "占 Token {share}",
    "say.usage.subscription_no_money": "订阅用量不折算成钱",
    "say.usage.sum.cached": "缓存输入",
    "say.usage.sum.output": "输出",
    "say.usage.sum.processed": "处理总量",
    "say.usage.sum.saved": "缓存节省",
    "say.usage.sum.uncached": "未缓存输入",
    "say.usage.threads": "{n} 个对话",
    "say.usage.token_count": "{n} Token",
    "say.usage.total": "合计",
    "say.usage.unknown": "未知",
    "say.usage.unpriced_share": "{share} 的 Token 未定价",
    "say.usage.with_agents": "含子代理",
    "say.ws.baseline_building":
      "正在做第一次备份：已看过 {files} 个文件、{bytes, bytes}。这段时间里命令与外部 agent 的改动还回退不了。",
    "say.ws.baseline_stale": "基线过时了，正在重建。",
    "say.ws.cleaned_rebuild": "这个 worktree 已清掉。看文件、差异或开终端之前要先重建。",
    "say.ws.git_dirty_approx": "未提交的路径数在短时间里可能偏大。",
    "say.ws.has_changes": "有 {n} 处没提交的改动",
    "say.ws.last_conv_delete":
      "这是这个 worktree 里最后一条对话。删除之后它没有改动就清掉，有改动就留下。",
    "say.ws.no_conversation": "里面没有对话",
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
    "why.avail.baseline_not_ready": "这个工作区还在做第一次备份，这一轮不能回到从前",
    "why.avail.boundary_passed": "下一轮已经开始改文件，这一轮的检查点放弃了",
    "why.avail.coverage_gap": "这一轮里有一步没有来得及备份，不能回到从前",
    "why.avail.daemon_restart": "Kraka 重启了",
    "why.avail.disabled": "这个功能关着",
    "why.avail.error": "出错了",
    "why.avail.executor_unconfirmed": "没能确认执行者已经停下",
    "why.avail.expired": "检查点已过保留期",
    "why.avail.failed": "检查点没有拍成",
    "why.avail.inherited": "这是分叉时继承来的历史",
    "why.avail.never_ran": "这一轮没有运行过",
    "why.avail.no_space": "磁盘空间不足，这一轮没有备份",
    "why.avail.not_ended": "这一轮还没结束",
    "why.avail.not_reported": "执行者没有报告用量",
    "why.avail.pending": "检查点还在拍",
    "why.avail.rewound_with_files": "这一轮的改动已经随一次回退撤销了",
    "why.avail.scan_timeout": "工作区太大，这一轮结束时的备份没有做完",
    "why.avail.store_reset": "检查点的数据库被重置过",
    "why.avail.timeout": "超时了",
    "why.avail.unavailable": "检查点不可用",
    "why.avail.unknown": "现在不可用",
    "why.cleanup.changes": "有改动",
    "why.cleanup.in_use": "还在用",
    "why.cleanup.unknown": "判断不了有没有改动",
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
    "why.exec.no_credential": "没有可用的模型凭据",
    "why.exec.not_installed": "没有安装",
    "why.exec.not_logged_in": "还没有登录",
    "why.exec.probe_failed": "检查没有通过",
    "why.exec.unknown": "现在用不了",
    "why.exec.version_unsupported": "这个版本不受支持",
    "why.model.endpoint_unreachable": "连不上端点",
    "why.model.needs_login": "需要重新登录",
    "why.model.no_credential": "没有可用的凭据",
    "why.model.policy_denied": "最近一次被供应商的策略拒绝",
    "why.model.unknown": "现在用不了",
    "why.quota.disabled": "这一家的额度查询没有打开",
    "why.quota.expired": "那一家的登录过期了（Kraka 不替它刷新）",
    "why.quota.not_logged_in": "还没有登录",
    "why.quota.not_observed": "暂无数据",
    "why.quota.not_provided": "这一家不提供",
    "why.quota.temporarily_unavailable": "暂时取不到",
    "why.quota.unknown": "不可用",
  },
};
