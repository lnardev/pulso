import { Check, ListChecks, Plus, X } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import type { TodoTask } from "../../lib/todo";
import { useAppStore } from "../../store/useAppStore";
import { useTodoStore } from "../../store/useTodoStore";

/** The title of the card, with how far the list has got. */
function Title({ done, total }: { done: number; total: number }) {
  return (
    <div className="flex items-center gap-1.5 text-xs font-semibold text-fg">
      <ListChecks size={14} aria-hidden className="shrink-0 text-accent" />
      <h2 className="flex-1">To do</h2>
      {total > 0 && <span className="font-normal text-muted">{`${done} of ${total}`}</span>}
    </div>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);

  return (
    <div role="progressbar" aria-label="Tasks done" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-1 overflow-hidden rounded-full bg-hover">
      <div className={`h-full rounded-full transition-[width] ${percent === 100 ? "bg-green-500" : "bg-accent"}`} style={{ width: `${percent}%` }} />
    </div>
  );
}

/** Goes to the workspace a task was started in, if it is still there. */
function Where({ workspaceId }: { workspaceId: string | null }) {
  const workspace = useAppStore((state) => state.workspaces.find((entry) => entry.id === workspaceId && !entry.archived));
  if (!workspace) return null;

  return (
    <button type="button" className="max-w-[40%] shrink-0 truncate rounded px-1 py-1 text-[11px] text-muted hover:bg-hover hover:text-fg" aria-label={`Go to ${workspace.name}`} title={`Go to ${workspace.name}`} onClick={() => useAppStore.getState().selectWorkspace(workspace.id)}>
      {workspace.name}
    </button>
  );
}

/** A tick box and the text, which takes the task up or leaves it. */
function Task({ task, current = false }: { task: TodoTask; current?: boolean }) {
  const { toggle, remove, start, stop } = useTodoStore.getState();
  const press = (): void => (current ? stop() : start(task.id, useAppStore.getState().activeWorkspaceId));

  return (
    <li className="group flex items-start gap-1">
      <span className="relative mt-1.5 flex size-3.5 shrink-0 items-center justify-center">
        <input type="checkbox" aria-label={task.text} className={`peer size-3.5 cursor-pointer appearance-none rounded-full border checked:border-accent checked:bg-accent ${current ? "border-2 border-accent" : "border-muted"}`} checked={task.done} onChange={() => toggle(task.id)} />
        <Check size={10} strokeWidth={3} aria-hidden className="pointer-events-none absolute hidden text-white peer-checked:block" />
      </span>
      {task.done ? (
        <span className="min-w-0 flex-1 break-words px-1 py-1 text-xs text-muted line-through">{task.text}</span>
      ) : (
        <button type="button" className={`min-w-0 flex-1 break-words rounded px-1 py-1 text-left text-xs text-fg hover:bg-hover ${current ? "font-medium" : ""}`} title={current ? "Stop working on it" : "Work on it now"} onClick={press}>
          {task.text}
        </button>
      )}
      {current && <Where workspaceId={task.workspaceId} />}
      <button type="button" className="icon-button shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Remove ${task.text}`} title="Remove" onClick={() => remove(task.id)}>
        <X size={12} aria-hidden />
      </button>
    </li>
  );
}

/** The line a task is written in. */
function NewTask({ disabled }: { disabled: boolean }) {
  const [text, setText] = useState("");
  const add = (event: KeyboardEvent): void => {
    // While an accent is being composed, Enter only ends it.
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    useTodoStore.getState().add(text);
    setText("");
  };

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 py-1 text-muted">
      <Plus size={14} aria-hidden className="shrink-0" />
      <input type="text" autoFocus aria-label="Add a task" placeholder="Add task" disabled={disabled} className="min-w-0 flex-1 select-text bg-transparent text-xs text-fg outline-none disabled:opacity-40" value={text} onChange={(event) => setText(event.target.value)} onKeyDown={add} />
    </div>
  );
}

/** The task in hand, apart from the rest. */
function Current({ task }: { task: TodoTask }) {
  return (
    <div role="group" aria-label="Now" className="mt-1.5 border-b border-border pb-1">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-accent">Now</p>
      <ul>
        <Task task={task} current />
      </ul>
    </div>
  );
}

/** Where a task is added, and what is done cleared away. */
function ListEnd({ loaded, anyDone }: { loaded: boolean; anyDone: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <NewTask disabled={!loaded} />
      {anyDone && (
        <button type="button" className="shrink-0 rounded px-1 py-0.5 text-[11px] text-muted hover:bg-hover hover:text-fg" onClick={() => useTodoStore.getState().clearDone()}>
          Clear done
        </button>
      )}
    </div>
  );
}

/** What there is to do, the task in hand first: a card over the foot of the sidebar. */
export function TodoList() {
  const { list, loaded, error } = useTodoStore();
  const current = list.tasks.find((task) => task.id === list.now);
  const pending = list.tasks.filter((task) => !task.done && task !== current);
  const done = list.tasks.filter((task) => task.done);

  return (
    <div role="dialog" aria-label="To do" className="absolute inset-x-2 bottom-full z-20 mb-1 rounded-lg border border-border bg-bg px-2.5 py-2 text-left shadow-xl">
      <Title done={done.length} total={list.tasks.length} />
      {error && (
        <p role="alert" className="mt-1 select-text break-words text-xs text-red-400">
          {error}
        </p>
      )}
      <Progress done={done.length} total={list.tasks.length} />
      {current && <Current task={current} />}
      {/* What is left to do comes first. */}
      <ul className="mt-1 max-h-40 overflow-y-auto">
        {[...pending, ...done].map((task) => (
          <Task key={task.id} task={task} />
        ))}
      </ul>
      <ListEnd loaded={loaded} anyDone={done.length > 0} />
    </div>
  );
}
