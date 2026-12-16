import type { Output } from "./types";

/** Readable text from structured output that is still streaming: the string values, without keys or syntax. */
export function previewJson(raw: string): string {
  const values: string[] = [];
  const stack: string[] = [];
  let expectKey = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "{" || c === "[") {
      stack.push(c);
      expectKey = c === "{";
    } else if (c === "}" || c === "]") {
      stack.pop();
    } else if (c === ",") {
      expectKey = stack.at(-1) === "{";
    } else if (c === ":") {
      expectKey = false;
    } else if (c === '"') {
      let text = "";
      for (i++; i < raw.length && raw[i] !== '"'; i++) {
        if (raw[i] !== "\\") {
          text += raw[i];
          continue;
        }
        const escape = raw[++i];
        if (escape === "n") text += "\n";
        else if (escape === "t") text += " ";
        else if (escape === "u") {
          if (i + 4 < raw.length) text += String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16));
          i += 4;
        } else if (escape && !"rbf".includes(escape)) text += escape;
      }
      if (!expectKey && text) values.push(text);
    }
  }
  return values.join("\n");
}

const HIDDEN = ["format_used", "stance_used"];
export const outputFields = (output: Output) => Object.entries(output).filter(([key]) => !HIDDEN.includes(key));
export const outputText = (output: Output) => outputFields(output).map(([, v]) => (Array.isArray(v) ? v.join("\n") : v)).join("\n");

/** "hook_options" -> "Hook options" */
export function label(key: string): string {
  const text = key.replaceAll("_", " ").toLowerCase();
  return text[0].toUpperCase() + text.slice(1);
}

export const clock = (ts: number) => new Date(ts).toLocaleTimeString("en-GB");
export const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

export function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Parse the notebook's "Title: / URL: / Published: / Content:" search output. */
export function sources(output: string): { title: string; url: string; date: string }[] {
  return [...output.matchAll(/^Title: (.*)\nURL: (https?:\/\/\S+)(?:\nPublished: (.*))?$/gm)].map(([, title, url, published]) => {
    const time = Date.parse(published ?? "");
    return { title, url, date: Number.isNaN(time) ? "no date" : new Date(time).toLocaleDateString("en-GB", { month: "short", year: "numeric" }) };
  });
}

export const host = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : url);
