import React, { useContext, useEffect, useState } from "react";
import type { DataApi } from "../data/api.ts";
import { HMS_BLURB } from "../domain/hls.ts";
import { teamHello, teamNumber, whatsappLink, emptyServiceState, type ServiceState } from "../domain/service.ts";
import { HotelCtx } from "./kit.tsx";

/** Shown to an HLS hotel (lock software only) that taps an HMS page. No preview: it explains in one line and offers to buy. */
export function HmsLocked({ api, page, label }: { api: DataApi; page: string; label: string }) {
  const hotel = useContext(HotelCtx);
  const [st, setSt] = useState<ServiceState>(emptyServiceState());
  useEffect(() => { api.getServiceState().then(setSt).catch(() => { /* the office number is used */ }); }, [api]);
  const name = hotel?.name ?? "our hotel";
  const hello = teamHello(st, "sales");
  const text = `${hello}, ${name} uses the OFORTT lock software (HLS). We would like to buy the OFORTT HMS${label ? `, starting with ${label}` : ""}.`;
  return (
    <div className="card" style={{ maxWidth: 560, margin: "24px auto", textAlign: "center" }}>
      <div aria-hidden="true" style={{ fontSize: 34, marginBottom: 6 }}>🔒</div>
      <h2 style={{ marginTop: 0 }}>{label} is part of the OFORTT HMS</h2>
      {HMS_BLURB[page] && <p className="mute" style={{ margin: "0 0 12px" }}>{HMS_BLURB[page]}</p>}
      <p style={{ margin: "0 0 16px" }}>Your hotel has the lock software (HLS). Get the full hotel management system to use this, with bills, bookings, reports and more.</p>
      <a className="btn green" href={whatsappLink(text, teamNumber(st, "sales"))} target="_blank" rel="noreferrer">Buy the HMS on WhatsApp{st.team.sales?.name ? ` (${st.team.sales.name})` : ""}</a>
    </div>
  );
}
