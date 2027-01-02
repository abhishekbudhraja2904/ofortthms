// Public demo entry: the real app on in-browser sample data. Nothing is saved or sent anywhere.
import "./demoStorage.ts";
import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryDataApi } from "./data/memory.ts";
import { MemoryLockProvider } from "../../lock/memory-provider.ts";
import { buildSetupPayload, defaultSetup } from "./domain/setup.ts";
import { App } from "./ui/App.tsx";
import { PublicBookPage, PublicCheckinPage, parsePublicRoute } from "./ui/Public.tsx";
import { DemoKit } from "./ui/DemoTour.tsx";

const server = new MemoryDataApi({ seedDemoData: true });
const lock = new MemoryLockProvider();

function Root() {
  const [hash, setHash] = React.useState(location.hash);
  React.useEffect(() => { const h = () => setHash(location.hash); window.addEventListener("hashchange", h); return () => window.removeEventListener("hashchange", h); }, []);
  const pub = parsePublicRoute(hash);
  if (pub) return pub.kind === "book" ? <PublicBookPage api={server} slug={pub.key} /> : <PublicCheckinPage api={server} token={pub.key} />;
  return <><App api={server} lock={lock} showLockReport showLookAndFeel /><DemoKit /></>;
}

(async () => {
  // the demo hotel is already set up, so a visitor starts inside the app and not in the setup wizard
  const s = defaultSetup();
  s.hotel.name = "Hotel Sunrise"; s.hotel.city = "New Delhi"; s.hotel.phone = "9811000000"; s.ownerName = "Rakesh Sharma";
  // ?busy=1 gives a bigger hotel with a long history: 70 rooms and 800 bookings, so lists and reports can be tried with many entries
  const busy = new URLSearchParams(location.search).has("busy");
  if (busy) { s.floors = 5; s.perFloor = 14; }
  await server.createHotelFromSetup(buildSetupPayload(s));
  if (busy) server.seedBusy(800);
  // the demo starts with velocity tilt off; it can still be switched on in Look and feel
  await server.adminSetUiEffect("velocity_tilt", false);
  createRoot(document.getElementById("root")!).render(<Root />);
})();
