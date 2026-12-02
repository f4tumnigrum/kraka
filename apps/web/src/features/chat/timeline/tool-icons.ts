import {
  Bot,
  Brain,
  FileText,
  Globe,
  Link,
  ListTodo,
  type LucideIcon,
  Search,
  SquarePen,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import type { WorkKind } from "@kraka/interface-core";

export const workIcons: Readonly<Record<WorkKind, LucideIcon>> = {
  edit: SquarePen,
  command: SquareTerminal,
  read: FileText,
  search: Search,
  fetch: Link,
  webSearch: Globe,
  agent: Bot,
  plan: ListTodo,
  other: Wrench,
  thought: Brain,
};
