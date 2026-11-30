// Development entry: in-browser data, no server. Open dist/dev/index.html.
import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryDataApi } from "./data/memory.ts";
import { MemoryLockProvider } from "../../lock/memory-provider.ts";
import { App } from "./ui/App.tsx";

const api = new MemoryDataApi({ seedDemoData: true });
const lock = new MemoryLockProvider();
(window as any).__lock = lock; // dev only: lock.encoderConnected = false, lock.failNextVerify = true
createRoot(document.getElementById("root")!).render(<App api={api} lock={lock} />);
