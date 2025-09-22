import React, { useEffect, useState } from "react";
import { TransportPlatform } from "../platform/transport";

export default function TransportBadge() {
  const [visible, setVisible] = useState<boolean>(
    () => typeof window !== "undefined" && localStorage.getItem("dh.showTransport") === "1"
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key?.toLowerCase?.() ?? "";
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && key === "t") {
        const next = !visible;
        setVisible(next);
        try { localStorage.setItem("dh.showTransport", next ? "1" : "0"); } catch {}
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      style={{
        position: "fixed",
        right: 12,
        bottom: 12,
        padding: "6px 10px",
        fontSize: 12,
        borderRadius: 8,
        background: "rgba(0,0,0,0.6)",
        color: "#fff",
        zIndex: 99999,
        backdropFilter: "blur(4px)"
      }}
    >
      Transport: <strong style={{ marginLeft: 4 }}>{TransportPlatform}</strong>
    </div>
  );
}
