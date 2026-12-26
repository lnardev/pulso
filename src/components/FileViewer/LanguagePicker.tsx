import { Braces, Check, Sparkles } from "lucide-react";
import { useState } from "react";
import { detectLanguage, LANGUAGE_LIST } from "../../lib/language";
import { type FileTab, useAppStore } from "../../store/useAppStore";
import { ContextMenu, MenuItem } from "../ContextMenu";

/** The language the file is coloured as, and the list to choose another. */
export function LanguagePicker({ file, text }: { file: FileTab; text: string }) {
  const setFileLanguage = useAppStore((state) => state.setFileLanguage);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const shown = file.language ?? detectLanguage(file.path, text).name;
  const choose = (language: string | undefined) => (): void => {
    setFileLanguage(file.path, language);
    setAt(null);
  };

  return (
    <>
      <button
        type="button"
        aria-label="Language"
        aria-haspopup="menu"
        className="flex shrink-0 items-center gap-1 hover:text-fg"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAt({ x: box.right, y: box.bottom });
        }}
      >
        <Braces size={12} aria-hidden />
        {shown}
      </button>
      {at && (
        <ContextMenu label="Language" at={at} align="end" onClose={() => setAt(null)}>
          <MenuItem icon={Sparkles} label="Auto Detect" onPick={choose(undefined)} />
          <hr className="my-1 border-border" />
          <div className="max-h-72 overflow-y-auto">
            {LANGUAGE_LIST.map(({ name }) => (
              <MenuItem key={name} icon={name === shown ? Check : Braces} label={name} onPick={choose(name)} />
            ))}
          </div>
        </ContextMenu>
      )}
    </>
  );
}
