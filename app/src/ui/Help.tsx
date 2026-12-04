// Help and support: who to call, and what version this is.
import React from "react";
import { MAKER, BUILD_DATE } from "../branding.ts";
import { useContext } from "react";
import { HotelCtx } from "./kit.tsx";

export function HelpPage() {
  const hotel = useContext(HotelCtx);
  const phoneDigits = MAKER.phone.replace(/[^\d+]/g, "");
  return (
    <>
      <div className="top"><div><h1>Help and support</h1><p className="mute">Who built this and how to reach them.</p></div></div>
      <div className="card" style={{ maxWidth: 560 }}>
        <h3 style={{ marginTop: 0 }}>Built and supported by {MAKER.name}</h3>
        <p className="mute" style={{ marginTop: 0 }}>If something does not work, or you need a hand, contact us. Please say your hotel name{hotel?.name ? ` (${hotel.name})` : ""} and what you were doing.</p>
        <p style={{ margin: "6px 0" }}>Website: <a href={MAKER.site} target="_blank" rel="noreferrer">{MAKER.site.replace("https://", "")}</a></p>
        {MAKER.phone && <p style={{ margin: "6px 0" }}>Phone / WhatsApp: <a href={"tel:" + phoneDigits}>{MAKER.phone}</a></p>}
        {MAKER.email && <p style={{ margin: "6px 0" }}>Email: <a href={"mailto:" + MAKER.email}>{MAKER.email}</a></p>}
        {BUILD_DATE && <p className="sm mute" style={{ marginBottom: 0 }}>App version dated {BUILD_DATE}. Please mention this when you report a problem.</p>}
      </div>
    </>
  );
}
