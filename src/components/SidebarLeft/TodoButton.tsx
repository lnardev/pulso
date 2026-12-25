import { ListChecks } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { onCard } from "../../lib/todo";
import { useDismiss } from "../../lib/useDismiss";
import { useTodoStore } from "../../store/useTodoStore";
import { TodoBoard } from "./TodoBoard";
import { TodoList } from "./TodoList";

/** Opens the to do list over the sidebar; a number on it says how much is left. */
export function TodoButton() {
  const list = useTodoStore((state) => state.list);
  const [open, setOpen] = useState(false);
  const [board, setBoard] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const pending = list.tasks.filter((task) => onCard(task) && !task.done).length;
  const current = list.tasks.find((task) => task.id === list.now);

  // Read at once, for the number.
  useEffect(() => void useTodoStore.getState().load(), []);
  /** What had the keyboard before the list took it. */
  const before = useRef<Element | null>(null);
  const toggle = (): void => {
    if (!open) before.current = document.activeElement;
    setOpen(!open);
  };
  const openBoard = (): void => {
    // The window gives the keyboard back to what has it now, so not to the card that is going.
    if (before.current instanceof HTMLElement) before.current.focus();
    setOpen(false);
    setBoard(true);
  };
  useDismiss(wrapper, open, () => {
    // After a click elsewhere the keyboard is already where it was clicked.
    if (wrapper.current?.contains(document.activeElement) && before.current instanceof HTMLElement) before.current.focus();
    setOpen(false);
  });

  return (
    <div ref={wrapper} className="flex">
      <button type="button" className="icon-button relative" aria-label={pending > 0 ? `To do, ${pending} pending` : "To do"} title={current ? `Now: ${current.text}` : "To do"} aria-expanded={open} onClick={toggle}>
        <ListChecks size={16} aria-hidden className={current ? "text-accent" : undefined} />
        {pending > 0 && (
          <span aria-hidden className="absolute -right-1 -top-1 min-w-3.5 rounded-full bg-accent px-0.5 text-[9px] font-semibold leading-3.5 text-white">
            {pending}
          </span>
        )}
      </button>
      {open && <TodoList onOpenBoard={openBoard} />}
      {board && <TodoBoard onClose={() => setBoard(false)} />}
    </div>
  );
}
