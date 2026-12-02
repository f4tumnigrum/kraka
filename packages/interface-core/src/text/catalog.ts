import type {
  AccentChoice,
  Density,
  Fit,
  FontSource,
  Levels,
  LevelSource,
  MaterialChoice,
  Mode,
  Overlay,
  WindowBackground,
} from "../appearance";
import { brand } from "../brand";
import type { CommandGroup, CommandId } from "../commands";
import type {
  Assurance,
  ConversationStatus,
  DeviceKind,
  DeviceTier,
  Executor,
  PolicyPreset,
} from "../environment";
import type { FontId, PresetId } from "../fonts";
import type {
  ConversationAction,
  MarkKind,
  ProjectAction,
  Reason,
  RemovalNote,
  RowState,
  Signal,
  Standing,
} from "../listing";
import type { BaseThemeId, ThemeSource } from "../theme";
import type { Role, Weight } from "../typography";
import type { Clock, NotifyMode } from "../behavior";
import type { AskKind } from "../timeline/asks";
import type { ApprovalScope, ChildState, ToolKind } from "../timeline/thread";
import type { WorkKind } from "../timeline/turns";
import type { SnoozeChoice, ThreadAction, ThreadReason, ThreadState } from "../threads/thread-list";
import type { Os } from "../window";
import type { Value } from "./format";
import type { MessageArgs, MessageKey } from "./table";

type Args<K extends MessageKey> = K extends keyof MessageArgs
  ? [args: Readonly<Record<MessageArgs[K], Value>>]
  : [];

export type Say = <K extends MessageKey>(key: K, ...args: Args<K>) => string;

export function textOf(say: Say) {
  const hints: Partial<Record<CommandId, string>> = {
    "focus.next": say("say.keys.hint.focus_next"),
    "focus.previous": say("say.keys.hint.focus_previous"),
    "conversation.newInProject": say("say.keys.hint.new_in_project"),
    "list.search": say("say.keys.hint.search"),
    "conversation.previous": say("say.keys.hint.jump"),
    "conversation.next": say("say.keys.hint.jump"),
    "conversation.attention": say("say.keys.hint.attention"),
    "conversation.pin": say("say.keys.hint.open_conversation"),
    "conversation.archive": say("say.keys.hint.open_conversation"),
    "conversation.settle": say("say.keys.hint.open_conversation"),
    "appearance.mode": say("say.keys.hint.appearance_mode"),
  };
  return {
    app: brand.name,
    handoff: {
      title: (name: string) => say("say.handoff.switch_title", { name }),
      hint: (name: string) => say("say.handoff.switch_hint", { name }),
      confirm: say("act.handoff.switch_now"),
      cancel: say("act.handoff.undo_switch"),
      stop: say("act.handoff.stop_reply"),
      preparing: say("say.handoff.preparing_summary"),
      retry: say("act.common.retry"),
      proceed: say("act.handoff.proceed"),
      pending: (name: string) => say("say.handoff.switch_pending", { name }),
      pendingBefore: say("say.handoff.delivery_pending"),
      interrupt: say("say.handoff.reply_in_progress"),
      protection: say("say.handoff.fewer_protections"),
      jobs: (n: number, name: string) => say("say.handoff.remaining_jobs", { n, name }),
      agentSandbox: (name: string) => say("say.handoff.agent_sandbox", { name }),
      askNext: say("act.handoff.ask_next"),
      useWindow: say("act.handoff.use_window"),
      agents: (n: number) => say("say.handoff.children_continue", { n }),
      child: say("say.agent.child_method_unavailable.handoff"),
      quotes: say("say.handoff.quotes_masked"),
      stale: say("say.handoff.updated_summary"),
      note: (name: string) => say("say.handoff.note", { name }),
      package: say("say.handoff.package"),
      size: say("say.handoff.size"),
      estimate: (low: number, high: number) => say("say.handoff.estimate", { low, high }),
      tiers: {
        small: say("enum.HandoffTier.small"),
        medium: say("enum.HandoffTier.medium"),
        large: say("enum.HandoffTier.large"),
      },
    },
    frame: {
      navigation: say("say.frame.navigation"),
      attention: say("say.frame.attention"),
      toggleSidebar: say("act.frame.toggle_sidebar"),
      resizeSidebar: say("act.frame.resize_sidebar"),
      appMenu: say("act.frame.app_menu"),
    },
    start: {
      buildIn: (project: string): string => say("say.start.build_in", { project }),
      workOn: say("say.start.work_on"),
      withoutProject: say("act.start.without_project"),
      pickProject: say("act.start.pick_project"),
      project: say("act.start.project"),
      place: say("act.start.place"),
      binding: say("act.start.binding"),
      primary: say("enum.ConvPlace.primary"),
      newWorktree: say("enum.ConvPlace.new_worktree"),
      newWorktreeHint: say("say.start.new_worktree_hint"),
      worktrees: say("enum.ConvPlace.workspace"),
      cleaned: say("say.place.cleaned"),
      inUse: (n: number): string => say("say.start.in_use", { n }),
      executors: say("say.start.executors"),
      pickExecutor: say("say.start.pick_executor"),
      needExecutor: say("say.start.need_executor"),
      executorWhy: (why: string | null): string => {
        switch (why ?? "") {
          case "not_installed":
            return say("why.exec.not_installed");
          case "not_logged_in":
            return say("why.exec.not_logged_in");
          case "version_unsupported":
            return say("why.exec.version_unsupported");
          case "probe_failed":
            return say("why.exec.probe_failed");
          case "no_credential":
            return say("why.exec.no_credential");
          case "disabled":
            return say("why.exec.disabled");
          default:
            return say("why.exec.unknown");
        }
      },
    },
    composer: {
      label: say("say.composer.label"),
      placeholder: say("say.composer.placeholder"),
      placeholderNew: say("say.composer.placeholder_new"),
      send: say("act.composer.send"),
      queue: say("act.input.queue"),
      stop: say("act.turn.interrupt"),
      stopping: say("say.composer.stopping"),
      tooLong: say("say.composer.too_long"),
      attach: say("act.composer.attach"),
      detach: (name: string): string => say("act.composer.detach", { name }),
      tooLarge: say("say.input.attachment_too_large"),
      policy: say("say.composer.policy"),
      choosePolicy: say("act.policy.choose"),
      presets: {
        ask: say("say.composer.preset.ask"),
        workspace_auto: say("say.composer.preset.workspace_auto"),
        unattended: say("say.composer.preset.unattended"),
        full_access: say("say.composer.preset.full_access"),
      } satisfies Record<PolicyPreset, string>,
      fullAccessTitle: say("say.composer.full_access_title"),
      fullAccessWarn: say("say.policy.full_access_warn"),
      model: say("say.composer.model"),
      binding: say("say.composer.binding"),
      commands: say("say.composer.commands"),
      files: say("say.composer.files"),
      switchModel: say("act.composer.model"),
      compact: say("act.ctx.compact"),
      compactHint: say("say.composer.compact_hint"),
      clearContext: say("act.composer.clear"),
      renameHint: say("say.composer.rename_hint"),
      loading: say("say.list.loading"),
      search: say("say.composer.search"),
      noMatch: say("say.composer.no_match"),
      modelWhy: (why: string | null): string => {
        switch (why ?? "") {
          case "endpoint_unreachable":
            return say("why.model.endpoint_unreachable");
          case "needs_login":
            return say("why.model.needs_login");
          case "no_credential":
            return say("why.model.no_credential");
          case "policy_denied":
            return say("why.model.policy_denied");
          default:
            return say("why.model.unknown");
        }
      },
      effort: say("say.composer.effort"),
      effortDefault: say("say.composer.effort_default"),
      effortName: (name: string): string => {
        switch (name) {
          case "minimal":
            return say("say.composer.effort_level.minimal");
          case "low":
            return say("say.composer.effort_level.low");
          case "medium":
            return say("say.composer.effort_level.medium");
          case "high":
            return say("say.composer.effort_level.high");
          case "xhigh":
            return say("say.composer.effort_level.xhigh");
          case "max":
            return say("say.composer.effort_level.max");
          default:
            return name;
        }
      },
      held: say("say.composer.queue_held"),
      heldHint: say("say.queue.held_new_input_runs"),
      release: say("act.composer.release"),
      releaseLabel: say("act.queue.release"),
    },
    asks: {
      label: say("say.ask.label"),
      kinds: {
        approval: say("say.ask.approval"),
        plan: say("say.ask.plan"),
        question: say("say.ask.question"),
        secret: say("say.ask.secret"),
        limit: say("say.ask.limit"),
        review: say("say.ask.review"),
      } satisfies Record<AskKind, string>,
      page: (n: number, total: number): string => say("say.ask.page", { n, total }),
      collapse: say("act.ask.collapse"),
      expand: say("act.ask.expand"),
      reviewPlain: say("say.ask.review_plain"),
      previous: say("act.ask.previous"),
      next: say("act.ask.next"),
      nextQuestion: say("act.ask.next_question"),
      approvePlan: say("act.ask.approve_plan"),
      revisePlan: say("act.ask.revise_plan"),
      resets: (time: string): string => say("say.ask.resets", { time }),
      remind: say("act.ask.remind"),
      done: say("act.ask.done"),
      dismiss: say("act.ask.dismiss"),
    },
    timeline: {
      label: say("say.tl.label"),
      empty: say("say.tl.empty"),
      loadingOlder: say("say.tl.loading_older"),
      loading: say("say.tl.loading"),
      latest: say("act.tl.latest"),
      seconds: (n: number): string => say("say.tl.seconds", { n }),
      minutesSeconds: (m: number, s: number): string => say("say.tl.minutes_seconds", { m, s }),
      milliseconds: (n: number): string => say("say.tl.milliseconds", { n }),
      tokens: (n: string): string => say("say.tl.tokens", { n }),
      attachment: (name: string, size: string): string => say("say.tl.attachment", { name, size }),
      image: say("say.tl.image"),
      showMore: say("say.tl.show_more"),
      showLess: say("say.tl.show_less"),
      copy: say("say.tl.copy"),
      copied: say("say.tl.copied"),
      code: say("say.tl.code"),
      wrap: say("say.tl.wrap"),
      linkBlocked: (url: string): string => say("say.tl.link_blocked", { url }),
      imageBlocked: (url: string): string => say("say.tl.image_blocked", { url }),
      callouts: {
        note: say("say.tl.callout.note"),
        info: say("say.tl.callout.info"),
        tip: say("say.tl.callout.tip"),
        important: say("say.tl.callout.important"),
        warning: say("say.tl.callout.warning"),
        caution: say("say.tl.callout.caution"),
        danger: say("say.tl.callout.danger"),
        details: say("say.tl.callout.details"),
      },
      notes: say("say.tl.notes"),
      noteRef: (n: number): string => say("say.tl.note_ref", { n }),
      noteBack: (n: number): string => say("say.tl.note_back", { n }),
      emptyResponse: say("say.tl.empty_response"),
      copyMessage: say("act.tl.copy_message"),
      editFromHere: say("act.tl.edit_from_here"),
      fork: say("act.fork"),
      retry: say("act.common.retry"),
      cancel: say("act.common.cancel"),
      steer: say("say.tl.steer"),
      steerPending: say("say.tl.steer_pending"),
      fresh: say("say.tl.fresh"),
      undone: (n: number): string => say("say.tl.rewound_turns", { n }),
      worked: (time: string): string => say("say.tl.worked", { time }),
      workedPlain: say("say.tl.worked_plain"),
      stoppedAfter: (time: string): string => say("say.tl.stopped_after", { time }),
      stoppedPlain: say("say.tl.stopped_plain"),
      working: say("say.tl.working"),
      workingFor: (time: string): string => say("say.tl.working_for", { time }),
      sending: say("say.tl.sending"),
      stopping: say("say.turn.stopping"),
      unresponsive: say("say.tl.unresponsive"),
      forceStop: say("act.tl.force_stop"),
      waiting: {
        approval: say("say.tl.waiting.approval"),
        question: say("say.tl.waiting.question"),
        secret: say("say.tl.waiting.secret"),
        agents: (n: number): string => say("say.tl.waiting.agents", { n }),
      },
      ends: {
        failed: say("say.tl.end.failed"),
        interrupted: say("say.tl.end.interrupted"),
        lost: say("say.tl.end.lost"),
        superseded: say("say.tl.end.superseded"),
        undelivered: say("say.tl.end.undelivered"),
        limit: say("say.tl.end.limit"),
      },
      marks: {
        compacting: say("say.tl.mark.compacting"),
        compacted: say("say.tl.mark.compacted"),
        compactFailed: say("say.tl.mark.compact_failed"),
        cleared: say("say.tl.mark.cleared"),
        forked: say("say.tl.mark.forked"),
        switched: (name: string): string => say("say.tl.mark.switched", { name }),
      },
      thought: say("say.tl.thought"),
      thinking: say("say.tl.thinking"),
      did: {
        edit: say("say.tl.did.edit"),
        command: say("say.tl.did.command"),
        read: say("say.tl.did.read"),
        search: say("say.tl.did.search"),
        fetch: say("say.tl.did.fetch"),
        webSearch: say("say.tl.did.web_search"),
        agent: say("say.tl.did.agent"),
        plan: say("say.tl.did.plan"),
        other: say("say.tl.did.other"),
      } satisfies Record<ToolKind, string>,
      doing: {
        edit: say("say.tl.doing.edit"),
        command: say("say.tl.doing.command"),
        read: say("say.tl.doing.read"),
        search: say("say.tl.doing.search"),
        fetch: say("say.tl.doing.fetch"),
        webSearch: say("say.tl.doing.web_search"),
        agent: say("say.tl.doing.agent"),
        plan: say("say.tl.doing.plan"),
        other: say("say.tl.doing.other"),
      } satisfies Record<ToolKind, string>,
      sums: {
        edit: (n: number): string => say("say.tl.sum.edit", { n }),
        command: (n: number): string => say("say.tl.sum.command", { n }),
        read: (n: number): string => say("say.tl.sum.read", { n }),
        search: (n: number): string => say("say.tl.sum.search", { n }),
        fetch: (n: number): string => say("say.tl.sum.fetch", { n }),
        webSearch: (n: number): string => say("say.tl.sum.web_search", { n }),
        agent: (n: number): string => say("say.tl.sum.agent", { n }),
        plan: (): string => say("say.tl.sum.plan"),
        other: (n: number): string => say("say.tl.sum.other", { n }),
        thought: (): string => say("say.tl.sum.thought"),
      } satisfies Record<WorkKind, (n: number) => string>,
      moreWork: (n: number): string => say("say.tl.more_work", { n }),
      failedCount: (n: number): string => say("say.tl.failed_count", { n }),
      exitCode: (code: number): string => say("say.tl.exit_code", { code }),
      output: say("say.tl.output"),
      arguments: say("say.tl.arguments"),
      noOutput: say("say.tl.no_output"),
      truncated: say("say.tl.truncated"),
      planProgress: (done: number, total: number): string =>
        say("say.tl.plan_progress", { done, total }),
      approve: say("act.tl.approve"),
      decline: say("act.tl.decline"),
      moreChoices: say("act.tl.more_choices"),
      approveScopes: {
        session: say("act.tl.approve_session"),
        project: say("act.tl.approve_project"),
        persistent: say("act.tl.approve_persistent"),
      } satisfies Record<Exclude<ApprovalScope, "once">, string>,
      submit: say("act.tl.submit"),
      answerPlaceholder: say("say.tl.answer_placeholder"),
      saveSecret: say("act.tl.save_secret"),
      requests: {
        command: say("say.tl.request.command"),
        file: say("say.tl.request.file"),
        other: say("say.tl.request.other"),
        secret: say("say.tl.request.secret"),
        approved: say("say.tl.request.approved"),
        declined: say("say.tl.request.declined"),
        answered: say("say.tl.request.answered"),
        expired: say("say.tl.request.expired"),
        secretSaved: say("say.tl.request.secret_saved"),
      },
      children: {
        queued: say("say.tl.child.queued"),
        working: say("say.tl.child.working"),
        waiting: say("say.tl.child.waiting"),
        completed: say("say.tl.child.completed"),
        failed: say("say.tl.child.failed"),
        cancelled: say("say.tl.child.cancelled"),
      } satisfies Record<ChildState, string>,
      subagents: (n: number): string => say("say.tl.subagents", { n }),
      openThread: say("act.tl.open_thread"),
      changedFiles: (n: number): string => say("say.tl.changed_files", { n }),
      moreFiles: (n: number): string => say("say.tl.more_files", { n }),
      viewChanges: say("act.tl.view_changes"),
      hideChanges: say("act.tl.hide_changes"),
      diffUnavailable: say("say.tl.diff_unavailable"),
      queued: say("say.tl.queued"),
      sendNow: say("act.tl.send_now"),
      editQueued: say("act.tl.edit_queued"),
      removeQueued: say("act.tl.remove_queued"),
      editingQueued: say("say.tl.editing_queued"),
      revertTitle: say("say.tl.revert_title"),
      revertBody: say("say.tl.revert_body"),
      revertKeep: say("act.tl.revert_keep"),
      revertFiles: say("act.tl.revert_files"),
    },
    tabs: {
      label: say("say.tabs.label"),
      open: say("act.tabs.open"),
      closeOthers: say("act.tabs.close_others"),
      closeAfter: say("act.tabs.close_after"),
    },
    home: {
      title: say("say.home.title"),
      nothing: say("say.home.nothing"),
      navigationHint: say("say.home.navigation_hint"),
      conversation: say("say.home.conversation"),
      newConversation: say("act.list.new"),
    },
    threads: {
      working: say("say.threads.working"),
      snoozed: say("say.threads.snoozed"),
      settled: say("say.threads.settled"),
      archived: say("say.threads.archived"),
      archivedEmpty: say("say.threads.archived_empty"),
      partial: say("say.threads.partial"),
      earlier: say("act.threads.earlier"),
      until: (time: string): string => say("say.threads.until", { time }),
      settledAt: (time: string): string => say("say.threads.settled_at", { time }),
      todos: (n: number): string => say("say.threads.todos", { n }),
      rounds: (n: number): string => say("say.threads.rounds", { n }),
      showArchived: say("act.threads.show_archived"),
      scope: say("act.threads.scope"),
      scopeAll: say("say.threads.scope_all"),
      clear: say("say.threads.clear"),
      clearWorking: (n: number): string => say("say.threads.clear_working", { n }),
      undo: say("act.common.undo"),
      many: (action: string, n: number): string => say("act.threads.many", { action, n }),
      card: {
        project: say("say.threads.card.project"),
        branch: say("say.threads.card.branch"),
        executor: say("say.list.card.executor"),
        created: say("say.list.card.created"),
      },
      undone: {
        settle: say("say.threads.undone.settle"),
        snooze: say("say.threads.undone.snooze"),
        archive: say("say.threads.undone.archive"),
      },
      snoozeTitle: say("say.threads.snooze_title"),
      snoozeBody: say("say.threads.snooze_body"),
      snoozePast: say("say.threads.snooze_past"),
      snoozeCustom: say("act.threads.snooze_custom"),
      reasons: {
        permission: say("say.threads.reason.permission"),
        outdated: say("say.threads.reason.outdated"),
        busy: say("say.threads.reason.busy"),
      } satisfies Record<ThreadReason, string>,
      actions: {
        snooze: say("act.threads.snooze"),
        pin: say("act.list.pin"),
        unpin: say("act.list.unpin"),
        moveUp: say("act.threads.move_up"),
        moveDown: say("act.threads.move_down"),
        wake: say("act.threads.wake"),
        settle: say("act.threads.settle"),
        unsettle: say("act.threads.unsettle"),
        archive: say("act.list.archive"),
        unarchive: say("act.list.unarchive"),
        rename: say("act.list.rename"),
        copyLink: say("act.threads.copy_link"),
        copyId: say("act.common.copy_id"),
        remove: say("act.list.remove"),
      } satisfies Record<ThreadAction, string>,
      snoozeFor: {
        hour: say("act.threads.snooze_hour"),
        hours: say("act.threads.snooze_hours"),
        tomorrow: say("act.threads.snooze_tomorrow"),
        week: say("act.threads.snooze_week"),
      } satisfies Record<SnoozeChoice, string>,
      badges: {
        approval: say("say.threads.badge.approval"),
        answer: say("say.threads.badge.answer"),
        failure: say("say.threads.badge.failure"),
        quota: say("say.threads.badge.quota"),
        unknown: say("say.threads.badge.unknown"),
        wait: say("say.threads.badge.wait"),
        preparation: say("say.threads.badge.preparation"),
        work: say("say.threads.badge.work"),
        plan: say("say.threads.badge.plan"),
        check: say("say.threads.badge.check"),
      } satisfies Record<Exclude<ThreadState, "ready">, string>,
      states: {
        approval: say("say.threads.state.approval"),
        answer: say("say.threads.state.answer"),
        failure: say("say.threads.state.failure"),
        quota: say("say.threads.state.quota"),
        unknown: say("say.threads.state.unknown"),
        wait: say("say.threads.state.wait"),
        preparation: say("say.threads.state.preparation"),
        work: say("say.threads.state.work"),
        plan: say("say.threads.state.plan"),
        check: say("say.threads.state.check"),
        ready: say("say.threads.state.ready"),
      } satisfies Record<ThreadState, string>,
    },
    list: {
      searchLabel: say("say.list.search_label"),
      clearSearch: say("act.list.clear_search"),
      more: say("act.list.more"),
      pinned: say("say.list.pinned"),
      untitled: say("say.list.untitled"),
      noProject: say("say.project.none"),
      noMatch: say("say.list.no_match"),
      older: say("act.list.older"),
      loading: say("say.list.loading"),
      count: (n: number): string => say("say.list.count", { n }),
      failed: (reason: string): string => say("say.list.failed", { reason }),
      unexplained: (name: string): string => say("local.generic", { name }),
      dismiss: say("act.list.dismiss"),
      cancel: say("act.common.cancel"),
      new: say("act.list.new"),
      newIn: (name: string): string => say("act.list.new_in", { name }),
      newScratch: say("act.list.new_scratch"),
      addProject: say("act.list.project.add"),
      showArchived: say("act.list.show_archived"),
      collapseAll: say("act.list.collapse_all"),
      expandAll: say("act.list.expand_all"),
      renameTitle: say("say.list.rename_title"),
      renameProject: say("say.list.rename_project"),
      conversation: {
        rename: say("act.list.rename"),
        pin: say("act.list.pin"),
        unpin: say("act.list.unpin"),
        read: say("act.list.mark_read"),
        archive: say("act.list.archive"),
        unarchive: say("act.list.unarchive"),
        convert: say("act.project.convert"),
        copy_id: say("act.common.copy_id"),
        remove: say("act.list.remove"),
      } satisfies Record<ConversationAction, string>,
      project: {
        new: say("act.list.new"),
        rename: say("act.project.rename"),
        copy_path: say("act.list.copy_path"),
        copy_id: say("act.common.copy_id"),
        remove: say("act.project.remove"),
      } satisfies Record<ProjectAction, string>,
      reasons: {
        offline: say("say.conn.offline"),
        need_restricted: say("say.tier.need_restricted"),
        need_full: say("say.tier.need_full"),
        has_conversations: say("say.list.project_in_use"),
      } satisfies Record<Reason, string>,
      states: {
        approval: say("say.list.state.approval"),
        question: say("say.list.state.question"),
        stopping: say("say.list.state.stopping"),
        running: say("say.list.state.running"),
        waiting_agents: say("say.list.state.waiting_agents"),
        unbound: say("say.list.state.unbound"),
        interrupted: say("say.list.state.interrupted"),
        failed: say("say.list.state.failed"),
        held: say("say.list.state.held"),
        done: say("say.list.state.done"),
      } satisfies Record<RowState, string>,
      blocked: say("say.list.state.blocked"),
      statuses: {
        waiting_user: say("enum.ConvStatus.waiting_user"),
        stopping: say("enum.ConvStatus.stopping"),
        running: say("enum.ConvStatus.running"),
        unbound: say("enum.ConvStatus.unbound"),
        waiting_agents: say("enum.ConvStatus.waiting_agents"),
        interrupted: say("enum.ConvStatus.interrupted"),
        failed: say("enum.ConvStatus.failed"),
        held: say("enum.ConvStatus.held"),
        idle: say("enum.ConvStatus.idle"),
      } satisfies Record<ConversationStatus, string>,
      signals: {
        error: say("say.list.signal.error"),
        asks: say("say.list.signal.asks"),
        busy: say("say.list.signal.busy"),
      } satisfies Record<Signal, string>,
      executors: {
        kernel: say("enum.Executor.kernel"),
        claude_code: say("enum.Executor.claude_code"),
        codex: say("enum.Executor.codex"),
        opencode: say("enum.Executor.opencode"),
        pi: say("enum.Executor.pi"),
        acp: say("enum.Executor.acp"),
      } satisfies Record<Executor, string>,
      presets: {
        ask: say("enum.PolicyPreset.ask"),
        workspace_auto: say("enum.PolicyPreset.workspace_auto"),
        full_access: say("enum.PolicyPreset.full_access"),
        unattended: say("enum.PolicyPreset.unattended"),
      } satisfies Record<PolicyPreset, string>,
      guards: {
        os_kraka: say("say.obs.assurance.os_kraka"),
        os_executor: say("say.obs.assurance.os_executor"),
        gate: say("say.obs.assurance.gate"),
        none: say("say.obs.assurance.none"),
      } satisfies Record<Assurance, string>,
      card: {
        directory: say("say.list.card.directory"),
        executor: say("say.list.card.executor"),
        policy: say("say.list.card.policy"),
        created: say("say.list.card.created"),
      },
      worktree: say("say.list.card.worktree"),
      unread: say("say.list.card.unread"),
      changes: (n: number): string => say("say.ws.has_changes", { n }),
      shared: say("say.obs.shared_dir"),
      approvals: (n: number): string => say("say.list.card.approvals", { n }),
      questions: (n: number): string => say("say.list.card.questions", { n }),
      mark: (kind: MarkKind, n: number): string => {
        switch (kind) {
          case "archived":
            return say("say.list.mark.archived");
          case "imported":
            return say("say.list.mark.imported");
          case "frozen":
            return say("say.list.mark.frozen");
          case "damaged":
            return say("say.list.mark.damaged");
          case "missing":
            return say("say.list.mark.missing");
          case "cleaned":
            return say("say.place.cleaned");
          case "unconfirmed":
            return say("say.place.config_pending");
          case "policy_unavailable":
            return say("say.obs.policy_unavailable");
          case "full_access":
            return say("enum.PolicyPreset.full_access");
          case "gate":
            return say("say.obs.assurance.gate");
          case "unguarded":
            return say("say.obs.assurance.none");
          case "queued":
            return say("say.list.mark.queued", { n });
          case "jobs":
            return say("say.list.mark.jobs", { n });
          case "agents":
            return say("say.list.mark.agents", { n });
          case "timers":
            return say("say.list.mark.timers", { n });
        }
      },
      removing: {
        title: say("say.list.remove.title"),
        body: say("say.list.remove.body"),
        note: (note: RemovalNote, dependents: number): string => {
          switch (note) {
            case "running":
              return say("say.list.remove.running");
            case "retained":
              return say("say.conv.delete_retained", { n: dependents });
            case "scratch":
              return say("say.project.scratch_delete");
            case "worktree":
              return say("say.ws.last_conv_delete");
          }
        },
        confirm: say("act.list.remove_confirm"),
      },
      removingProject: {
        title: say("act.project.remove"),
        body: say("say.project.remove_confirm"),
        confirm: say("act.project.remove"),
      },
      adding: {
        title: say("say.list.add.title"),
        description: say("say.list.add.description"),
        root: say("say.list.add.root"),
        rootHint: say("say.list.add.root_hint"),
        label: say("say.list.add.label"),
        labelHint: say("say.list.add.label_hint"),
        confirm: say("act.list.project.add_confirm"),
      },
    },
    conn: {
      local: say("say.conn.local"),
      remote: say("say.conn.remote"),
      standings: {
        offline: say("say.conn.offline"),
        connecting: say("say.conn.connecting"),
        reconnecting: say("say.conn.reconnecting_now"),
        serving: say("say.conn.connected"),
        draining: say("say.conn.draining"),
        safe_mode: say("say.conn.safe_mode"),
        stopping: say("say.conn.stopping"),
      } satisfies Record<Standing, string>,
      tiers: {
        read_only: say("enum.DeviceTier.read_only"),
        restricted: say("enum.DeviceTier.restricted"),
        full: say("enum.DeviceTier.full"),
      } satisfies Record<DeviceTier, string>,
      deviceKinds: {
        desktop: say("enum.DeviceKind.desktop"),
        cli: say("enum.DeviceKind.cli"),
        web: say("enum.DeviceKind.web"),
        share: say("enum.DeviceKind.share"),
      } satisfies Record<DeviceKind, string>,
      notices: say("act.list.notices"),
      notice: {
        safe_mode: say("say.daemon.safe_mode"),
        draining: say("say.daemon.draining"),
        prev_crash: say("say.daemon.prev_crash"),
        staged: say("enum.UpgradeState.staged"),
        probation: say("enum.UpgradeState.probation"),
        rolled_back: say("enum.UpgradeState.rolled_back"),
      },
      newDevice: (name: string, kind: string, platform: string, registered: number): string =>
        say("say.dev.new_local_device", { name, kind, platform, registered }),
      acknowledge: say("act.dev.acknowledge"),
      unknown: say("say.obs.unknown"),
    },
    time: {
      now: say("say.time.now"),
      minutes: (n: number): string => say("say.time.minutes", { n }),
      hours: (n: number): string => say("say.time.hours", { n }),
      days: (n: number): string => say("say.time.days", { n }),
      at: (at: number): string => say("say.time.at", { at }),
    },
    settings: {
      title: say("say.set.title"),
      back: say("act.set.back"),
      saveError: say("say.set.save_error"),
      general: say("say.set.page.general"),
      appearance: say("say.set.page.appearance"),
      keys: say("say.set.page.keys"),
      about: say("say.set.page.about"),
      restore: say("act.set.restore"),
      restoreRow: (name: string): string => say("act.set.restore_row", { name }),
      search: say("say.set.search"),
      searchNone: say("say.set.search_none"),
    },
    general: {
      description: say("say.set.general"),
      region: { title: say("say.set.region"), description: say("say.set.region_description") },
      clock: {
        title: say("say.clock.title"),
        example: (time: string): string => say("say.clock.example", { time }),
        choices: {
          auto: say("say.clock.auto"),
          h12: say("say.clock.h12"),
          h24: say("say.clock.h24"),
        } satisfies Record<Clock, string>,
      },
      notify: {
        title: say("say.notify.title"),
        description: say("say.notify.description"),
        choice: say("say.notify.choice"),
        hint: say("say.notify.hint"),
        modes: {
          off: say("say.notify.mode.off"),
          banner: say("say.notify.mode.banner"),
          sound: say("say.notify.mode.sound"),
          both: say("say.notify.mode.both"),
        } satisfies Record<NotifyMode, string>,
        denied: say("say.notify.denied"),
        unsupported: say("say.notify.unsupported"),
        blocked: say("say.notify.blocked"),
        openSettings: say("act.notify.open_settings"),
        test: say("act.notify.test"),
        testBody: say("say.notify.test_body"),
      },
      power: {
        title: say("say.power.title"),
        description: say("say.power.description"),
        keepAwake: say("say.power.keep_awake"),
        keepAwakeHint: say("say.power.keep_awake_hint"),
      },
      language: {
        choice: say("say.lang.choice"),
        system: (name: string): string => say("say.lang.system", { name }),
        followsSystem: {
          desktop: say("say.lang.follows_system.desktop"),
          web: say("say.lang.follows_system.web"),
        },
        applies: say("say.lang.applies"),
        systemDrawn: say("say.lang.system_drawn"),
      },
    },
    about: {
      version: say("say.about.version"),
      platform: say("say.about.platform"),
      desktop: say("say.about.desktop"),
      web: say("say.about.web"),
      os: {
        mac: say("say.about.os.mac"),
        windows: say("say.about.os.windows"),
        linux: say("say.about.os.linux"),
        other: say("say.about.os.other"),
      } satisfies Record<Os, string>,
    },
    look: {
      description: say("say.look.description"),
      reset: say("act.look.reset"),
      undo: say("act.look.undo"),
      mode: {
        title: say("say.look.mode.title"),
        description: say("say.look.mode.description"),
        modes: {
          light: say("say.look.mode.modes.light"),
          dark: say("say.look.mode.modes.dark"),
          system: say("say.look.mode.modes.system"),
        } satisfies Record<Mode, string>,
      },
      theme: {
        title: say("say.look.theme.title"),
        previous: say("act.look.theme.previous"),
        next: say("act.look.theme.next"),
        search: say("say.look.theme.search"),
        noMatch: say("say.look.theme.no_match"),
        groups: {
          base: say("say.look.theme.groups.base"),
          tweakcn: say("say.look.theme.groups.tweakcn"),
          saved: say("say.look.theme.groups.saved"),
        } satisfies Record<ThemeSource, string>,
        kinds: {
          base: say("say.look.theme.kinds.base"),
          tweakcn: say("say.look.theme.kinds.tweakcn"),
          saved: say("say.look.theme.kinds.saved"),
        } satisfies Record<ThemeSource, string>,
        importTheme: say("act.look.theme.import_theme"),
        more: say("act.look.theme.more"),
        copy: say("act.look.theme.copy"),
        copied: say("say.look.theme.copied"),
        copyFailed: say("say.look.theme.copy_failed"),
        edit: say("act.look.theme.edit"),
        editing: say("say.look.theme.editing"),
        editingCopied: say("say.look.theme.editing_copied"),
        rename: say("act.look.theme.rename"),
        remove: say("act.look.theme.remove"),
        renameTitle: say("say.look.theme.rename_title"),
        name: say("say.look.theme.name"),
        save: say("act.look.theme.save"),
        cancel: say("act.common.cancel"),
        removeTitle: say("say.look.theme.remove_title"),
        confirmRemove: say("act.look.theme.confirm_remove"),
        removeHint: (name: string, current: boolean): string =>
          say(current ? "say.look.theme.remove_hint_current" : "say.look.theme.remove_hint", {
            name,
          }),
        accent: say("say.look.theme.accent"),
        accents: {
          auto: say("say.look.theme.accents.auto"),
          theme: say("say.look.theme.accents.theme"),
          system: say("say.look.theme.accents.system"),
        } satisfies Record<AccentChoice, string>,
        accentAuto: say("say.look.theme.accent_auto"),
        accentTheme: say("say.look.theme.accent_theme"),
        accentSystem: {
          mac: say("say.look.theme.accent_system.mac"),
          windows: say("say.look.theme.accent_system.windows"),
          linux: say("say.look.theme.accent_system.linux"),
          other: say("say.look.theme.accent_system.other"),
        } satisfies Record<Os, string>,
        importing: {
          title: say("say.look.theme.importing.title"),
          description: say("say.look.theme.importing.description"),
          open: say("act.look.theme.importing.open"),
          code: say("say.look.theme.importing.code"),
          name: say("say.look.theme.importing.name"),
          preview: say("say.look.theme.importing.preview"),
          defaultName: say("say.look.theme.importing.default_name"),
          invalid: say("say.look.theme.importing.invalid"),
          noDark: say("say.look.theme.importing.no_dark"),
          ignored: (names: string): string => say("say.look.theme.importing.ignored", { names }),
          unusable: (names: string): string => say("say.look.theme.importing.unusable", { names }),
          full: (limit: number): string => say("say.look.theme.importing.full", { limit }),
          cancel: say("act.common.cancel"),
          save: say("act.look.theme.importing.save"),
        },
      },
      wallpaper: {
        title: say("say.look.wallpaper.title"),
        description: say("say.look.wallpaper.description"),
        add: say("act.look.wallpaper.add"),
        remove: say("act.look.wallpaper.remove"),
        clear: say("act.look.wallpaper.clear"),
        cancel: say("act.common.cancel"),
        emptyTitle: say("say.look.wallpaper.empty_title"),
        emptyHint: say("say.look.wallpaper.empty_hint"),
        drop: say("say.look.wallpaper.drop"),
        assignment: say("say.look.wallpaper.assignment"),
        forLight: say("say.look.wallpaper.for_light"),
        forDark: say("say.look.wallpaper.for_dark"),
        sameAsLight: say("say.look.wallpaper.same_as_light"),
        use: (name: string): string => say("act.look.wallpaper.use", { name }),
        inLight: say("say.look.wallpaper.in_light"),
        inDark: say("say.look.wallpaper.in_dark"),
        imported: (added: number, skipped: number): string => {
          const done =
            added === 0
              ? say("say.look.wallpaper.imported.none")
              : say("say.look.wallpaper.imported.added", { added });
          return skipped === 0
            ? done
            : say("say.look.wallpaper.imported.skipped", { done, skipped });
        },
        failed: say("say.look.wallpaper.failed"),
        full: (limit: number): string => say("say.look.wallpaper.full", { limit }),
        show: say("say.look.wallpaper.show"),
        showHint: say("say.look.wallpaper.show_hint"),
        hidden: say("say.look.wallpaper.hidden"),
        fit: say("say.look.wallpaper.fit"),
        fitHint: say("say.look.wallpaper.fit_hint"),
        fits: {
          cover: say("say.look.wallpaper.fits.cover"),
          contain: say("say.look.wallpaper.fits.contain"),
          stretch: say("say.look.wallpaper.fits.stretch"),
          tile: say("say.look.wallpaper.fits.tile"),
        } satisfies Record<Fit, string>,
        opacity: say("say.look.wallpaper.opacity"),
        opacityHint: say("say.look.wallpaper.opacity_hint"),
        advanced: say("say.look.wallpaper.advanced"),
        advancedHint: say("say.look.wallpaper.advanced_hint"),
        focal: say("say.look.wallpaper.focal"),
        focalHint: say("say.look.wallpaper.focal_hint"),
        points: [
          say("say.look.wallpaper.point.0"),
          say("say.look.wallpaper.point.1"),
          say("say.look.wallpaper.point.2"),
          say("say.look.wallpaper.point.3"),
          say("say.look.wallpaper.point.4"),
          say("say.look.wallpaper.point.5"),
          say("say.look.wallpaper.point.6"),
          say("say.look.wallpaper.point.7"),
          say("say.look.wallpaper.point.8"),
        ],
        blur: say("say.look.wallpaper.blur"),
        blurHint: say("say.look.wallpaper.blur_hint"),
        overlay: say("say.look.wallpaper.overlay"),
        overlayHint: say("say.look.wallpaper.overlay_hint"),
        overlays: {
          theme: say("say.look.wallpaper.overlays.theme"),
          dark: say("say.look.wallpaper.overlays.dark"),
          light: say("say.look.wallpaper.overlays.light"),
          none: say("say.look.wallpaper.overlays.none"),
        } satisfies Record<Overlay, string>,
        tint: say("say.look.wallpaper.tint"),
        tintHint: say("say.look.wallpaper.tint_hint"),
        removeTitle: say("say.look.wallpaper.remove_title"),
        removeHint: (name: string): string => say("say.look.wallpaper.remove_hint", { name }),
        clearTitle: say("say.look.wallpaper.clear_title"),
        clearHint: (amount: number): string => say("say.look.wallpaper.clear_hint", { amount }),
      },
      transparency: {
        title: say("say.look.transparency.title"),
        description: say("say.look.transparency.description"),
        background: say("say.look.transparency.background"),
        backgrounds: {
          solid: say("say.look.transparency.backgrounds.solid"),
          translucent: say("say.look.transparency.backgrounds.translucent"),
          wallpaper: say("say.look.transparency.backgrounds.wallpaper"),
        } satisfies Record<WindowBackground, string>,
        backgroundHints: {
          solid: say("say.look.transparency.background_hints.solid"),
          translucent: say("say.look.transparency.background_hints.translucent"),
          wallpaper: say("say.look.transparency.background_hints.wallpaper"),
        } satisfies Record<WindowBackground, string>,
        advanced: say("say.look.transparency.advanced"),
        advancedHint: (os: Os): string =>
          say(
            os === "mac"
              ? "say.look.transparency.advanced_hint.mac"
              : "say.look.transparency.advanced_hint.other",
          ),
        material: say("say.look.transparency.material"),
        materialHint: say("say.look.transparency.material_hint"),
        materialReduced: say("say.look.transparency.material_reduced"),
        materials: {
          auto: say("say.look.transparency.materials.auto"),
          sidebar: say("say.look.transparency.materials.sidebar"),
          "under-window": say("say.look.transparency.materials.under_window"),
          "under-page": say("say.look.transparency.materials.under_page"),
          window: say("say.look.transparency.materials.window"),
          content: say("say.look.transparency.materials.content"),
          titlebar: say("say.look.transparency.materials.titlebar"),
          header: say("say.look.transparency.materials.header"),
          popover: say("say.look.transparency.materials.popover"),
          menu: say("say.look.transparency.materials.menu"),
          sheet: say("say.look.transparency.materials.sheet"),
          hud: say("say.look.transparency.materials.hud"),
          "fullscreen-ui": say("say.look.transparency.materials.fullscreen_ui"),
          tooltip: say("say.look.transparency.materials.tooltip"),
          selection: say("say.look.transparency.materials.selection"),
          mica: say("say.look.transparency.materials.mica"),
          tabbed: say("say.look.transparency.materials.tabbed"),
          acrylic: say("say.look.transparency.materials.acrylic"),
          solid: say("say.look.transparency.materials.solid"),
        } satisfies Record<MaterialChoice, string>,
        groups: {
          window: say("say.look.transparency.groups.window"),
          floating: say("say.look.transparency.groups.floating"),
        },
        inactive: say("say.look.transparency.inactive"),
        inactiveHint: say("say.look.transparency.inactive_hint"),
        levels: say("say.look.transparency.levels"),
        sources: {
          auto: say("say.look.transparency.sources.auto"),
          custom: say("say.look.transparency.sources.custom"),
        } satisfies Record<LevelSource, string>,
        autoMaterial: say("say.look.transparency.auto_material"),
        autoWallpaper: say("say.look.transparency.auto_wallpaper"),
        custom: say("say.look.transparency.custom"),
        nothing: (material: boolean): string =>
          say(
            material ? "say.look.transparency.nothing_material" : "say.look.transparency.nothing",
          ),
        opaque: say("say.look.transparency.opaque"),
        surfaces: {
          sidebar: {
            title: say("say.look.transparency.surfaces.sidebar.title"),
            hint: say("say.look.transparency.surfaces.sidebar.hint"),
            label: say("say.look.transparency.surfaces.sidebar.label"),
          },
          content: {
            title: say("say.look.transparency.surfaces.content.title"),
            hint: say("say.look.transparency.surfaces.content.hint"),
            label: say("say.look.transparency.surfaces.content.label"),
          },
          panels: {
            title: say("say.look.transparency.surfaces.panels.title"),
            hint: say("say.look.transparency.surfaces.panels.hint"),
            label: say("say.look.transparency.surfaces.panels.label"),
          },
          menus: {
            title: say("say.look.transparency.surfaces.menus.title"),
            hint: say("say.look.transparency.surfaces.menus.hint"),
            label: say("say.look.transparency.surfaces.menus.label"),
          },
          blur: {
            title: say("say.look.transparency.surfaces.blur.title"),
            hint: say("say.look.transparency.surfaces.blur.hint"),
            label: say("say.look.transparency.surfaces.blur.label"),
          },
        } satisfies Record<
          keyof Levels,
          { readonly title: string; readonly hint: string; readonly label: string }
        >,
      },
      typography: {
        title: say("say.look.typography.title"),
        description: say("say.look.typography.description"),
        sample: say("say.look.typography.sample"),
        code: say("say.look.typography.code"),
        source: say("say.look.typography.source"),
        sourceHint: say("say.look.typography.source_hint"),
        themeFonts: (sans: string, mono: string): string =>
          say("say.look.typography.theme_fonts", { sans, mono }),
        sources: {
          theme: say("say.look.typography.sources.theme"),
          preset: say("say.look.typography.sources.preset"),
          custom: say("say.look.typography.sources.custom"),
        } satisfies Record<FontSource, string>,
        preset: say("say.look.typography.preset"),
        presetHints: {
          system: say("say.look.typography.preset_hints.system"),
          geist: say("say.look.typography.preset_hints.geist"),
          reading: say("say.look.typography.preset_hints.reading"),
        } satisfies Record<PresetId, string>,
        density: say("say.look.typography.density"),
        densityHint: say("say.look.typography.density_hint"),
        densities: {
          comfortable: say("say.look.typography.densities.comfortable"),
          compact: say("say.look.typography.densities.compact"),
        } satisfies Record<Density, string>,
        scale: say("say.look.typography.scale"),
        scaleHint: (os: Os): string =>
          say(
            os === "mac"
              ? "say.look.typography.scale_hint.mac"
              : "say.look.typography.scale_hint.other",
          ),
        uiFont: say("say.look.typography.ui_font"),
        uiFontHint: say("say.look.typography.ui_font_hint"),
        contentFont: say("say.look.typography.content_font"),
        contentFontHint: say("say.look.typography.content_font_hint"),
        codeFont: say("say.look.typography.code_font"),
        codeFontHint: say("say.look.typography.code_font_hint"),
        opticalSizing: say("say.look.typography.optical_sizing"),
        opticalSizingHint: say("say.look.typography.optical_sizing_hint"),
        ligatures: say("say.look.typography.ligatures"),
        ligaturesHint: say("say.look.typography.ligatures_hint"),
        advanced: say("say.look.typography.advanced"),
        advancedHint: say("say.look.typography.advanced_hint"),
        role: say("say.look.typography.role"),
        resetRole: say("act.look.typography.reset_role"),
        size: say("say.look.typography.size"),
        lineHeight: say("say.look.typography.line_height"),
        weight: say("say.look.typography.weight"),
        weights: {
          400: say("say.look.typography.weights.400"),
          500: say("say.look.typography.weights.500"),
          600: say("say.look.typography.weights.600"),
        } satisfies Record<Weight, string>,
        roles: {
          uiNano: say("say.look.typography.roles.ui_nano"),
          uiMicro: say("say.look.typography.roles.ui_micro"),
          uiCaption: say("say.look.typography.roles.ui_caption"),
          uiLabel: say("say.look.typography.roles.ui_label"),
          uiBody: say("say.look.typography.roles.ui_body"),
          uiTitle: say("say.look.typography.roles.ui_title"),
          contentSmall: say("say.look.typography.roles.content_small"),
          contentBody: say("say.look.typography.roles.content_body"),
          headingSmall: say("say.look.typography.roles.heading_small"),
          heading: say("say.look.typography.roles.heading"),
          code: say("say.look.typography.roles.code"),
          kbd: say("say.look.typography.roles.kbd"),
        } satisfies Record<Role, string>,
      },
    },
    themes: {
      kraka: say("say.look.base_theme.kraka"),
      neutral: say("say.look.base_theme.neutral"),
      paper: say("say.look.base_theme.paper"),
      slate: say("say.look.base_theme.slate"),
    } satisfies Record<BaseThemeId, string>,
    fonts: {
      "theme-sans": say("say.look.font.theme_sans"),
      "theme-serif": say("say.look.font.theme_serif"),
      "theme-mono": say("say.look.font.theme_mono"),
      system: say("say.look.font.system"),
      geist: say("say.look.font.geist"),
      serif: say("say.look.font.serif"),
      "system-mono": say("say.look.font.system_mono"),
      "geist-mono": say("say.look.font.geist_mono"),
      "geist-serif": say("say.look.font.geist_serif"),
    } satisfies Record<FontId, string>,
    presets: {
      system: say("say.look.font_preset.system"),
      geist: say("say.look.font_preset.geist"),
      reading: say("say.look.font_preset.reading"),
    } satisfies Record<PresetId, string>,
    commands: {
      "settings.open": say("act.cmd.settings.open"),
      "keys.open": say("act.cmd.keys.open"),
      "navigation.back": say("act.cmd.navigation.back"),
      "navigation.forward": say("act.cmd.navigation.forward"),
      "focus.next": say("act.cmd.focus.next"),
      "focus.previous": say("act.cmd.focus.previous"),
      "tab.new": say("act.cmd.tab.new"),
      "tab.close": say("act.cmd.tab.close"),
      "tab.reopen": say("act.cmd.tab.reopen"),
      "tab.next": say("act.cmd.tab.next"),
      "tab.previous": say("act.cmd.tab.previous"),
      "tab.select.1": say("act.cmd.tab.select", { n: 1 }),
      "tab.select.2": say("act.cmd.tab.select", { n: 2 }),
      "tab.select.3": say("act.cmd.tab.select", { n: 3 }),
      "tab.select.4": say("act.cmd.tab.select", { n: 4 }),
      "tab.select.5": say("act.cmd.tab.select", { n: 5 }),
      "tab.select.6": say("act.cmd.tab.select", { n: 6 }),
      "tab.select.7": say("act.cmd.tab.select", { n: 7 }),
      "tab.select.8": say("act.cmd.tab.select", { n: 8 }),
      "tab.select.9": say("act.cmd.tab.last"),
      "conversation.new": say("act.cmd.conversation.new"),
      "conversation.newInProject": say("act.cmd.conversation.new_in_project"),
      "list.search": say("act.cmd.list.search"),
      "conversation.previous": say("act.cmd.conversation.previous"),
      "conversation.next": say("act.cmd.conversation.next"),
      "conversation.attention": say("act.cmd.conversation.attention"),
      "conversation.jump.1": say("act.cmd.conversation.jump", { n: 1 }),
      "conversation.jump.2": say("act.cmd.conversation.jump", { n: 2 }),
      "conversation.jump.3": say("act.cmd.conversation.jump", { n: 3 }),
      "conversation.jump.4": say("act.cmd.conversation.jump", { n: 4 }),
      "conversation.jump.5": say("act.cmd.conversation.jump", { n: 5 }),
      "conversation.jump.6": say("act.cmd.conversation.jump", { n: 6 }),
      "conversation.jump.7": say("act.cmd.conversation.jump", { n: 7 }),
      "conversation.jump.8": say("act.cmd.conversation.jump", { n: 8 }),
      "conversation.jump.9": say("act.cmd.conversation.jump", { n: 9 }),
      "conversation.pin": say("act.cmd.conversation.pin"),
      "conversation.archive": say("act.cmd.conversation.archive"),
      "conversation.settle": say("act.cmd.conversation.settle"),
      "sidebar.toggle": say("act.cmd.sidebar.toggle"),
      "list.archived": say("act.cmd.list.archived"),
      "appearance.mode": say("act.cmd.appearance.mode"),
      "view.actualSize": say("act.menu.actual_size"),
      "view.zoomIn": say("act.menu.zoom_in"),
      "view.zoomOut": say("act.menu.zoom_out"),
    } satisfies Record<CommandId, string>,
    keys: {
      description: say("say.keys.description"),
      web: say("say.keys.web"),
      search: say("say.keys.search"),
      byKeys: say("act.keys.by_keys"),
      pressToSearch: say("say.keys.press_to_search"),
      noMatch: say("say.keys.no_match"),
      unused: (keys: string): string => say("say.keys.unused", { keys }),
      groups: {
        general: {
          title: say("say.keys.group.general"),
          description: say("say.keys.group.general_description"),
        },
        tabs: {
          title: say("say.keys.group.tabs"),
          description: say("say.keys.group.tabs_description"),
        },
        conversations: {
          title: say("say.keys.group.conversations"),
          description: say("say.keys.group.conversations_description"),
        },
        view: {
          title: say("say.keys.group.view"),
          description: say("say.keys.group.view_description"),
        },
      } satisfies Record<CommandGroup, { readonly title: string; readonly description: string }>,
      hint: (id: CommandId): string | null => hints[id] ?? null,
      jumpAll: say("act.cmd.conversation.jump_all"),
      jumpHint: say("say.keys.hint.jump"),
      jumpItem: (n: number): string => say("say.keys.jump_item", { n }),
      tabAll: say("act.cmd.tab.select_all"),
      tabHint: say("say.keys.hint.tab_select"),
      tabItem: (n: number): string =>
        n >= 9 ? say("say.keys.tab_last") : say("say.keys.tab_item", { n }),
      add: say("act.keys.add"),
      addFor: (name: string): string => say("act.keys.add_for", { name }),
      recording: say("say.keys.recording"),
      editing: say("say.keys.editing"),
      remove: say("act.keys.remove"),
      replace: say("act.keys.replace"),
      cancel: say("act.common.cancel"),
      taken: (keys: string, name: string): string => say("say.keys.taken", { keys, name }),
      takenBy: (name: string): string => say("say.keys.taken_by", { name }),
      reserved: (keys: string, what: string): string => say("say.keys.reserved", { keys, what }),
      system: (keys: string): string => say("say.keys.system", { keys }),
      browser: (keys: string): string => say("say.keys.browser", { keys }),
      plain: (os: Os): string => say(os === "mac" ? "say.keys.plain.mac" : "say.keys.plain.other"),
      restoreTo: (keys: string): string => say("act.keys.restore_to", { keys }),
      restoreNone: say("act.keys.restore_none"),
      reset: say("act.keys.reset"),
      undo: say("act.keys.undo"),
      chip: (keys: string, name: string): string => say("say.keys.chip", { keys, name }),
      customized: say("say.keys.customized"),
      none: say("say.keys.none"),
    },
    host: {
      recovering: say("local.client.desktop.core_unavailable"),
      failed: say("local.client.desktop.core_crash_loop"),
      restart: say("act.desk.restart"),
    },
    menu: (os: Os) => {
      const mac = os === "mac";
      return {
        about: (name: string): string => say("act.menu.about", { name }),
        services: say("act.menu.services"),
        hide: (name: string): string => say("act.menu.hide", { name }),
        hideOthers: say("act.menu.hide_others"),
        showAll: say("act.menu.show_all"),
        quit: (name: string): string =>
          mac
            ? say("act.menu.quit.mac", { name })
            : say(os === "windows" ? "act.menu.quit.windows" : "act.menu.quit.other"),
        file: say("act.menu.file"),
        edit: say("act.menu.edit"),
        view: say(mac ? "act.menu.view.mac" : "act.menu.view.other"),
        window: say("act.menu.window"),
        close: say(mac ? "act.menu.close.mac" : "act.menu.close.other"),
        undo: say("act.menu.undo"),
        redo: say("act.menu.redo"),
        cut: say("act.menu.cut"),
        copy: say(mac ? "act.menu.copy.mac" : "act.menu.copy.other"),
        paste: say("act.menu.paste"),
        pasteAndMatchStyle: say("act.menu.paste_and_match_style"),
        delete: say("act.menu.delete"),
        selectAll: say("act.menu.select_all"),
        speech: say("act.menu.speech"),
        startSpeaking: say("act.menu.start_speaking"),
        stopSpeaking: say("act.menu.stop_speaking"),
        minimize: say("act.menu.minimize"),
        zoom: say("act.menu.zoom"),
        front: say("act.menu.front"),
        actualSize: say("act.menu.actual_size"),
        zoomIn: say("act.menu.zoom_in"),
        zoomOut: say("act.menu.zoom_out"),
        fullScreen: say(mac ? "act.menu.full_screen.mac" : "act.menu.full_screen.other"),
        reload: say(mac ? "act.menu.reload.mac" : "act.menu.reload.other"),
        devTools: say("act.menu.dev_tools"),
        addToDictionary: say("act.menu.add_to_dictionary"),
        lookUp: (words: string): string => say("act.menu.look_up", { words }),
      };
    },
  };
}

export type Text = ReturnType<typeof textOf>;
