import { portrait } from "./chat-portrait.ts";
import { Face } from "./avatar.tsx";
import { Shuffle } from "lucide-react";
import "./chat-wave.css";
import { useEffect, useRef, useState, type CSSProperties } from "react";
type Look = { photo?: string; wallpaper?: string; color?: string };
const colors = ["#494949", "#265985", "#22665d", "#734b81", "#914a36"];
function withLooks(
  mode: "readonly" | "readwrite",
  run: (store: IDBObjectStore) => void,
) {
  return new Promise<void>((resolve, reject) => {
    // Keeps its first name, as in chat.tsx, so saved looks survive.
    const db = indexedDB.open("anybot-appearance", 1);
    db.onupgradeneeded = () => db.result.createObjectStore("looks");
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      try {
        const tx = db.result.transaction("looks", mode);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        run(tx.objectStore("looks"));
      } catch (error) {
        reject(error);
      } finally {
        db.result.close();
      }
    };
  });
}
export function useChatLooks(ids: string[]) {
  const [all, set] = useState<Record<string, Look>>({});
  const keys = JSON.stringify(ids);
  const sequence = useRef(0);
  const applied = useRef(new Map<string, number>());
  // A delayed batch must not undo a newer save or storage notification.
  // Only successful operations supersede earlier results for the same bot.
  function merge(version: number, values: Record<string, Look>) {
    const changes: Record<string, Look> = {};
    for (const bot of Object.keys(values)) {
      if ((applied.current.get(bot) ?? 0) > version) continue;
      applied.current.set(bot, version);
      changes[bot] = values[bot];
    }
    if (Object.keys(changes).length) set((prev) => ({ ...prev, ...changes }));
  }
  useEffect(() => {
    if (!ids.length) return;
    let active = true;
    const roster = new Set(ids);
    async function update(bots: Iterable<string>) {
      const version = ++sequence.current;
      const values: Record<string, Look> = {};
      await withLooks("readonly", (store) => {
        for (const bot of bots) {
          // A failed request should leave the other bots' reads intact.
          try {
            const request = store.get(bot);
            request.onsuccess = () => {
              values[bot] = request.result ?? {};
            };
            request.onerror = (event) => event.preventDefault();
          } catch {}
        }
      });
      if (active) merge(version, values);
    }
    void update(roster).catch(() => {});
    function changed(e: StorageEvent) {
      if (e.key !== "anybot.look" || !e.newValue) return;
      const bot = e.newValue.split(":")[0];
      if (roster.has(bot)) void update([bot]).catch(() => {});
    }
    window.addEventListener("storage", changed);
    return () => {
      active = false;
      window.removeEventListener("storage", changed);
    };
  }, [keys]);
  return {
    all,
    async save(bot: string, value: Look) {
      const version = ++sequence.current;
      await withLooks("readwrite", (store) => store.put(value, bot));
      merge(version, { [bot]: value });
      try {
        localStorage.setItem("anybot.look", bot + ":" + Date.now());
      } catch {}
    },
  };
}
export function chatStyle(look?: Look, tint?: string): CSSProperties {
  const wallpaper = look?.wallpaper;
  return {
    "--mine": look?.color ?? tint,
    "--mine-ink": look?.color || tint ? "#fff" : undefined,
    backgroundImage: wallpaper
      ? 'linear-gradient(color-mix(in srgb,var(--canvas) 82%,transparent),color-mix(in srgb,var(--canvas) 82%,transparent)),url("' +
        wallpaper +
        '")'
      : undefined,
    backgroundSize: "cover",
    backgroundPosition: "center",
  } as CSSProperties;
}
type Crop = { image: HTMLImageElement; x: number; y: number; zoom: number };
function render({ image, x, y, zoom }: Crop, photo = true) {
  const canvas = document.createElement("canvas");
  const w = image.naturalWidth,
    h = image.naturalHeight,
    side = Math.min(w, h) / zoom;
  const ratio = Math.min(1, 1280 / Math.max(w, h));
  canvas.width = photo ? 192 : Math.max(1, Math.round(w * ratio));
  canvas.height = photo ? 192 : Math.max(1, Math.round(h * ratio));
  canvas
    .getContext("2d")!
    .drawImage(
      image,
      photo ? (w - side) * x : 0,
      photo ? (h - side) * y : 0,
      photo ? side : w,
      photo ? side : h,
      0,
      0,
      canvas.width,
      canvas.height,
    );
  return canvas.toDataURL("image/jpeg", 0.85);
}
export function Customize({
  current,
  avatar,
  color,
  tint,
  name,
  save,
}: {
  current?: Look;
  avatar?: number;
  color?: string | null;
  tint?: string;
  name?: string;
  save: (value: Look) => Promise<void>;
}) {
  const [draft, set] = useState<Look>(),
    [crop, position] = useState<Crop>(),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [saved, done] = useState(false);
  const value = draft ?? current ?? {};
  function edit(update: Look) {
    fail("");
    set({ ...value, ...update });
    done(false);
  }
  async function file(file: File, photo: boolean) {
    lock(true);
    fail("");
    try {
      if (
        file.size > 8 * 1024 * 1024 ||
        !/^image\/(png|jpeg|webp)$/.test(file.type)
      )
        throw Error();
      const image = new Image();
      image.src = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await image.decode();
      const source = { image, x: 0.5, y: 0.5, zoom: 1 };
      if (photo) position(source);
      edit({ [photo ? "photo" : "wallpaper"]: render(source, photo) });
    } catch {
      fail("Choose a JPEG, PNG or WebP up to 8 MB.");
    } finally {
      lock(false);
    }
  }
  return (
    <div className="chat-appearance">
      <small>
        Photos and generated portraits stay on this device. Save to use them in
        chat and the bot list.
      </small>
      <div className="chat-sample" style={chatStyle(value, tint)}>
        <div>
          {value.photo ? (
            <img
              alt="Portrait preview"
              width={76}
              height={76}
              src={value.photo}
            />
          ) : (
            avatar !== undefined && (
              <Face id={avatar} color={color} animated={false} />
            )
          )}
          <b>{name}</b>
        </div>
        <span>Hello</span>
      </div>
      <fieldset disabled={busy} className="chat-tools">
        <legend>Portrait and background</legend>
        <div>
          <button
            type="button"
            onClick={() => {
              try {
                edit({ photo: portrait() });
                position(undefined);
                fail("");
              } catch {
                fail("Couldn’t draw a portrait on this device.");
              }
            }}
          >
            <Shuffle size={16} /> Generate locally
          </button>
          {value.photo && (
            <button
              type="button"
              onClick={() => {
                position(undefined);
                edit({ photo: undefined });
              }}
            >
              Remove photo
            </button>
          )}
        </div>
        {(["Photo", "Background"] as const).map((label) => (
          <label key={label}>
            {label}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void file(f, label === "Photo");
              }}
            />
          </label>
        ))}
        {crop &&
          (["zoom", "x", "y"] as const).map((field, i) => (
            <label key={field}>
              {["Zoom", "Horizontal", "Vertical"][i]}
              <input
                type="range"
                min={i ? 0 : 1}
                max={i ? 1 : 4}
                step=".01"
                value={crop[field]}
                onChange={(e) => {
                  const next = { ...crop, [field]: Number(e.target.value) };
                  position(next);
                  edit({ photo: render(next) });
                }}
              />
            </label>
          ))}

        {value.wallpaper && (
          <button type="button" onClick={() => edit({ wallpaper: undefined })}>
            Remove background
          </button>
        )}
      </fieldset>
      <fieldset disabled={busy} className="chat-tools">
        <legend>Message color</legend>
        <div style={{ display: "flex", gap: 8 }}>
          {colors.map((color, i) => (
            <button
              type="button"
              key={color}
              aria-label={
                ["Graphite", "Blue", "Pine", "Plum", "Clay"][i] + " chat"
              }
              aria-pressed={value.color === color}
              style={{
                width: 28,
                height: 28,
                padding: 0,
                borderRadius: "50%",
                background: color,
                color: "white",
              }}
              onClick={() => edit({ color })}
            >
              {value.color === color ? "✓" : ""}
            </button>
          ))}
        </div>
        {value.color && (
          <button type="button" onClick={() => edit({ color: undefined })}>
            Use bot color
          </button>
        )}
      </fieldset>
      <div className="chat-save">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            position(undefined);
            fail("");
            set({});
            done(false);
          }}
        >
          Reset appearance
        </button>
        <button
          type="button"
          disabled={busy || !draft}
          onClick={async () => {
            lock(true);
            fail("");
            try {
              await save(value);
              done(true);
              set(undefined);
            } catch {
              fail("Couldn’t save on this device.");
            } finally {
              lock(false);
            }
          }}
        >
          Save appearance
        </button>
      </div>
      {saved && <small role="status">Appearance saved</small>}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
