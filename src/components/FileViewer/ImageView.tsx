import { useEffect, useState } from "react";
import { imageType } from "../../lib/images";
import { baseName } from "../../lib/paths";
import { fsReadImage } from "../../lib/tauri";
import { formatSize } from "../../lib/text";
import { OpenFile } from "./OpenFile";

interface Picture {
  /** A `data:` address, the only kind the window policy lets an image come from. */
  source: string | null;
  size: number;
  error: string | null;
}

const NONE: Picture = { source: null, size: 0, error: null };

function dataAddress(bytes: ArrayBuffer, type: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes], { type }));
  });
}

/** The picture, read again when the window gets the focus back. */
function usePicture(path: string): Picture {
  const [picture, setPicture] = useState<Picture>(NONE);

  useEffect(() => {
    let current = true;
    const type = imageType(path) ?? "application/octet-stream";
    const read = (): void => {
      fsReadImage(path)
        .then(async (bytes) => ({ source: await dataAddress(bytes, type), size: bytes.byteLength, error: null }))
        .then((found) => {
          if (current) setPicture(found);
        })
        .catch((failure: unknown) => {
          if (current) setPicture({ ...NONE, error: String(failure) });
        });
    };
    read();
    window.addEventListener("focus", read);
    return () => {
      current = false;
      window.removeEventListener("focus", read);
    };
  }, [path]);

  return picture;
}

/** A picture in the centre pane, as large as fits and no larger than it is. */
export function ImageView({ path }: { path: string }) {
  const { source, size, error } = usePicture(path);
  const [dimensions, setDimensions] = useState<string | null>(null);
  const name = baseName(path);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-3 py-1 text-xs text-muted">
        {source && <span className="shrink-0">{formatSize(size)}</span>}
        {dimensions && <span className="shrink-0">{dimensions}</span>}
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <OpenFile path={path} />
        </div>
      </div>
      {error && (
        <p role="alert" className="select-text break-words px-3 py-3 text-sm text-red-400">
          {error}
        </p>
      )}
      {source && (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
          <img
            src={source}
            alt={name}
            className="max-h-full max-w-full object-contain"
            onLoad={(event) => setDimensions(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`)}
          />
        </div>
      )}
    </div>
  );
}
