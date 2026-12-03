import { memo } from "react";
import type { Entry } from "@kraka/interface-core";
import { Answer } from "./Answer";
import { ChildRows } from "./ChildRows";
import { NoteLine } from "./NoteLine";
import { PlanRow } from "./PlanRow";
import { ReplyRows } from "./ReplyRows";
import { RequestLine } from "./RequestLine";
import { SteerMessage } from "./SteerMessage";
import { WorkGroup } from "./WorkGroup";

export const EntryView = memo(function EntryView({ entry }: { readonly entry: Entry }) {
  switch (entry.type) {
    case "text":
      return <Answer message={entry.message} />;
    case "replies":
      return <ReplyRows entry={entry} />;
    case "steer":
      return <SteerMessage message={entry.message} read={entry.read} />;
    case "work":
      return <WorkGroup entry={entry} />;
    case "plan":
      return <PlanRow plan={entry.plan} />;
    case "children":
      return <ChildRows items={entry.children} />;
    case "note":
      return <NoteLine note={entry.note} />;
    case "request":
      return <RequestLine request={entry.request} />;
  }
});
