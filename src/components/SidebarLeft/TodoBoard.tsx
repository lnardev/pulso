import { ArrowLeft, ArrowRight, Check, GitBranchPlus, RotateCcw, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { branchFrom } from "../../lib/branchName";
import type { TodoColumn, TodoTask } from "../../lib/todo";
import type { Workspace } from "../../lib/tauri";
import { useAppStore } from "../../store/useAppStore";
import { useTodoStore } from "../../store/useTodoStore";
import { Modal } from "../TerminalPane/Modal";
import { NewWorktreeDialog } from "./NewWorktreeDialog";
import { NewTask } from "./TodoList";

const SELECT = "min-w-0 rounded border border-border bg-bg px-1 py-0.5 text-[11px] text-muted";

interface ProjectSelectProps {
  label: string;
  /** What choosing no project is called. */
  none: string;
  projects: Workspace[];
  value: string;
  onChange: (id: string) => void;
  className: string;
}

function ProjectSelect({ label, none, projects, value, onChange, className }: ProjectSelectProps) {
  return (
    <select aria-label={label} className={`${SELECT} ${className}`} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{none}</option>
      {projects.map((entry) => (
        <option key={entry.id} value={entry.id}>
          {entry.name}
        </option>
      ))}
    </select>
  );
}

/** The button that sends a pending task to the other column. */
function Move({ task }: { task: TodoTask }) {
  const to: TodoColumn = task.column === "backlog" ? "today" : "backlog";
  const label = `Move ${task.text} to ${to === "today" ? "Today" : "Backlog"}`;

  return (
    <button type="button" className="icon-button shrink-0" aria-label={label} title={label} onClick={() => useTodoStore.getState().move(task.id, to)}>
      {to === "today" ? <ArrowRight size={12} aria-hidden /> : <ArrowLeft size={12} aria-hidden />}
    </button>
  );
}

/** Opens the worktree window for a task; it needs a project to branch from. */
function StartButton({ task, disabled, onStart }: { task: TodoTask; disabled: boolean; onStart: (task: TodoTask) => void }) {
  return (
    <button
      type="button"
      className="icon-button shrink-0 disabled:opacity-40"
      aria-label={`Start ${task.text} in a worktree`}
      title={disabled ? "Choose an open project to start it" : "Start in a worktree"}
      disabled={disabled}
      onClick={() => onStart(task)}
    >
      <GitBranchPlus size={12} aria-hidden />
    </button>
  );
}

interface CardProps {
  task: TodoTask;
  projects: Workspace[];
  onStart: (task: TodoTask) => void;
}

function Card({ task, projects, onStart }: CardProps) {
  const { toggle, remove, assign } = useTodoStore.getState();
  // A project that is archived or gone is shown as none, without forgetting it.
  const project = projects.some((entry) => entry.id === task.workspaceId) ? (task.workspaceId ?? "") : "";

  return (
    <li className="rounded-md border border-border bg-bg p-2">
      <p className={`select-text break-words text-xs ${task.done ? "text-muted line-through" : "text-fg"}`}>{task.text}</p>
      <div className="mt-1.5 flex items-center gap-1">
        <ProjectSelect label={`Project of ${task.text}`} none="No project" projects={projects} value={project} onChange={(id) => assign(task.id, id || null)} className="mr-auto" />
        <button type="button" role="checkbox" aria-checked={task.done} className="icon-button shrink-0" aria-label={task.text} title={task.done ? "Mark as not done" : "Mark as done"} onClick={() => toggle(task.id)}>
          {task.done ? <RotateCcw size={12} aria-hidden /> : <Check size={12} aria-hidden />}
        </button>
        {!task.done && <StartButton task={task} disabled={project === ""} onStart={onStart} />}
        {!task.done && <Move task={task} />}
        <button type="button" className="icon-button shrink-0" aria-label={`Remove ${task.text}`} title="Remove" onClick={() => remove(task.id)}>
          <X size={12} aria-hidden />
        </button>
      </div>
    </li>
  );
}

interface ColumnProps {
  title: string;
  tasks: TodoTask[];
  projects: Workspace[];
  onStart: (task: TodoTask) => void;
  /** Under the cards: where one is added, or cleared away. */
  children?: ReactNode;
}

function Column({ title, tasks, projects, onStart, children }: ColumnProps) {
  return (
    <section aria-label={title} className="flex h-[26rem] min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-2">
      <h3 className="flex justify-between text-xs font-semibold text-fg">
        {title}
        <span className="font-normal text-muted">{tasks.length}</span>
      </h3>
      <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
        {tasks.map((task) => (
          <Card key={task.id} task={task} projects={projects} onStart={onStart} />
        ))}
        {tasks.length === 0 && <li className="py-4 text-center text-[11px] text-muted">Nothing here</li>}
      </ul>
      {children}
    </section>
  );
}

interface ColumnsProps {
  tasks: TodoTask[];
  projects: Workspace[];
  /** The project on show, or "" for all of them. */
  filter: string;
  loaded: boolean;
  onStart: (task: TodoTask) => void;
}

function Columns({ tasks, projects, filter, loaded, onStart }: ColumnsProps) {
  const pending = (column: TodoColumn): TodoTask[] => tasks.filter((task) => !task.done && task.column === column);
  const done = tasks.filter((task) => task.done);
  // In a row of its own, so that the line does not stretch down the column.
  const adding = (column: TodoColumn) => (
    <div className="flex">
      <NewTask label={`Add a task to ${column === "today" ? "Today" : "Backlog"}`} disabled={!loaded} onAdd={(text) => useTodoStore.getState().add(text, column, filter || null)} />
    </div>
  );

  return (
    <div className="grid grid-cols-3 gap-2">
      <Column title="Backlog" tasks={pending("backlog")} projects={projects} onStart={onStart}>
        {adding("backlog")}
      </Column>
      <Column title="Today" tasks={pending("today")} projects={projects} onStart={onStart}>
        {adding("today")}
      </Column>
      <Column title="Done" tasks={done} projects={projects} onStart={onStart}>
        {done.length > 0 && (
          <button type="button" className="self-end rounded px-1 py-0.5 text-[11px] text-muted hover:bg-hover hover:text-fg" onClick={() => useTodoStore.getState().clearDone(filter || undefined)}>
            Clear done
          </button>
        )}
      </Column>
    </div>
  );
}

/** A new worktree of the task's project, which takes the task up once it exists. */
function StartInWorktree({ task, project, onStarted, onClose }: { task: TodoTask; project: Workspace; onStarted: () => void; onClose: () => void }) {
  const take = (): void => {
    useTodoStore.getState().start(task.id, project.id);
    onStarted();
  };
  return <NewWorktreeDialog workspace={project} initialBranch={branchFrom(task.text)} instruction={task.text} onCreated={take} onClose={onClose} />;
}

/** Every task, by where it stands, for all projects or one. */
export function TodoBoard({ onClose }: { onClose: () => void }) {
  const { list, loaded, error } = useTodoStore();
  const workspaces = useAppStore((state) => state.workspaces);
  const [chosen, setChosen] = useState("");
  const [starting, setStarting] = useState<TodoTask | null>(null);
  const projects = workspaces.filter((entry) => !entry.archived);
  const filter = projects.some((entry) => entry.id === chosen) ? chosen : "";
  const shown = filter ? list.tasks.filter((task) => task.workspaceId === filter) : list.tasks;

  const startingIn = projects.find((entry) => entry.id === starting?.workspaceId);

  return (
    // Locked under the window of a worktree, so that Escape closes only that one.
    <Modal title="Task board" onClose={onClose} locked={starting !== null} wide>
      <ProjectSelect label="Show project" none="All projects" projects={projects} value={filter} onChange={setChosen} className="self-start text-xs" />
      {error && (
        <p role="alert" className="select-text break-words text-xs text-red-400">
          {error}
        </p>
      )}
      <Columns tasks={shown} projects={projects} filter={filter} loaded={loaded} onStart={setStarting} />
      {starting && startingIn && <StartInWorktree task={starting} project={startingIn} onStarted={onClose} onClose={() => setStarting(null)} />}
    </Modal>
  );
}
