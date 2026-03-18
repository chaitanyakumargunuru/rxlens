/**
 * RxLens — Production Frontend
 * Vite + React  |  No external UI library
 */


import { useState, useRef, useCallback, useEffect } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

// ─── Config ───────────────────────────────────────────────────────────────────
const API_BASE = (import.meta.env.VITE_API_URL ?? "http://localhost:8000").replace(/\/$/, "");
const UPLOAD_URL  = `${API_BASE}/process-prescription`;
const HEALTH_URL  = `${API_BASE}/health`;
const HISTORY_URL = `${API_BASE}/history`;
const MAX_MB      = 20;
const ALLOWED_EXT = [".jpg", ".jpeg", ".png", ".webp"];
const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp"];

// ─── Design tokens ────────────────────────────────────────────────────────────
const T = {
  primary:      "#7c3aed",
  primaryDim:   "rgba(124,58,237,0.10)",
  primaryGlow:  "rgba(124,58,237,0.20)",
  dark:         "#0f172a",
  dark2:        "#111827",
  slate:        "#475569",
  muted:        "#64748b",
  faint:        "#94a3b8",
  border:       "#e2e8f0",
  green:        "#16a34a",
  greenBg:      "#dcfce7",
  amber:        "#b45309",
  amberBg:      "rgba(255,251,235,0.9)",
  amberBorder:  "#fde68a",
  red:          "#dc2626",
  redBg:        "#fee2e2",
  glass:        "rgba(255,255,255,0.72)",
  glassHeavy:   "rgba(255,255,255,0.88)",
};

const glassCard = (extra = {}) => ({
  backdropFilter:  "blur(14px)",
  WebkitBackdropFilter: "blur(14px)",
  background:      T.glass,
  border:          "1px solid rgba(255,255,255,0.78)",
  borderRadius:    24,
  boxShadow:       `0 6px 28px ${T.primaryGlow}`,
  ...extra,
});

const btnPrimary = {
  background:   T.primary, color: "#fff", border: "none", borderRadius: 9999,
  padding: "12px 28px", fontWeight: 700, fontSize: 14, cursor: "pointer",
  boxShadow: `0 6px 20px ${T.primaryGlow}`, transition: "opacity .15s",
};

const btnGhost = {
  background: T.glassHeavy, color: T.dark2, border: "1px solid rgba(255,255,255,0.82)",
  borderRadius: 9999, padding: "12px 28px", fontWeight: 700, fontSize: 14,
  cursor: "pointer", transition: "opacity .15s",
};

function Pill({ bg, color, children }) {
  return (
    <span style={{
      background: bg, color, borderRadius: 9999, padding: "4px 13px", fontSize: 11,
      fontWeight: 700, letterSpacing: "0.5px", textTransform: "uppercase", whiteSpace: "nowrap",
    }}>{children}</span>
  );
}

// ─── Header ───────────────────────────────────────────────────────────────────
function Header({ apiOk, onReset, onShowHistory, currentPhase }) {
  const isHistory = currentPhase === "history";
  const isUpload = currentPhase === "upload" || currentPhase === "processing" || currentPhase === "error";

  return (
    <header className="no-print" style={{
      position: "sticky", top: 0, zIndex: 100,
      ...glassCard({ borderRadius: 0, boxShadow: `0 2px 20px ${T.primaryGlow}` }),
      padding: "0 40px", height: 64, display: "flex", alignItems: "center", justifyContent: "space-between",
      borderTop: "none", borderLeft: "none", borderRight: "none",
    }}>
      {/* Logo */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, cursor: "pointer" }} onClick={onReset}>
        <div style={{
          width: 38, height: 38, borderRadius: 19, background: T.primary,
          display: "flex", alignItems: "center", justifyContent: "center",
          boxShadow: `0 4px 14px ${T.primaryGlow}`,
        }}>
          {/* Changed Logo to "R" */}
          <span style={{ color: "#fff", fontWeight: 900, fontSize: 20, fontFamily: "serif" }}>R</span>
        </div>
        <span style={{ fontWeight: 800, fontSize: 19, color: T.primary, letterSpacing: "-0.4px" }}>
          RxLens
        </span>
      </div>

      {/* Nav */}
      <nav style={{ display: "flex", gap: 28, alignItems: "center" }}>
        <span onClick={onReset} style={{
          fontSize: 13, fontWeight: isUpload ? 700 : 600,
          color: isUpload ? T.primary : T.muted, cursor: "pointer",
          borderBottom: isUpload ? `2px solid ${T.primary}` : "2px solid transparent", paddingBottom: 2
        }}>Dashboard</span>

        <span onClick={onShowHistory} style={{
          fontSize: 13, fontWeight: isHistory ? 700 : 600,
          color: isHistory ? T.primary : T.muted, cursor: "pointer",
          borderBottom: isHistory ? `2px solid ${T.primary}` : "2px solid transparent", paddingBottom: 2
        }}>History</span>
      </nav>

      {/* Status */}
      <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
        <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
          <div style={{
            width: 7, height: 7, borderRadius: "50%",
            background: apiOk === null ? T.faint : apiOk ? "#22c55e" : T.red,
            boxShadow: apiOk ? "0 0 7px rgba(34,197,94,0.6)" : "none",
          }} />
          <span style={{ fontSize: 11, fontWeight: 700, color: T.faint, letterSpacing: "0.9px", textTransform: "uppercase" }}>
            {apiOk === null ? "Checking…" : apiOk ? "API Online" : "API Offline"}
          </span>
        </div>
        <button onClick={onReset} style={{ ...btnGhost, padding: "8px 18px", fontSize: 13 }}>New Scan</button>
      </div>
    </header>
  );
}

// ─── Upload Zone ──────────────────────────────────────────────────────────────
function UploadZone({ onFile }) {
  const [dragging, setDragging] = useState(false);
  const [err, setErr] = useState("");
  const inputRef = useRef();

  function validate(f) {
    setErr("");
    if (!ALLOWED_MIME.includes(f.type)) {
      setErr(`Unsupported format "${f.type}". Use JPEG, PNG, or WebP.`); return false;
    }
    if (f.size > MAX_MB * 1024 * 1024) {
      setErr(`File is too large (${(f.size / 1024 / 1024).toFixed(1)} MB). Max ${MAX_MB} MB.`); return false;
    }
    return true;
  }

  const onDrop = useCallback((e) => {
    e.preventDefault(); setDragging(false);
    const f = e.dataTransfer.files[0]; if (f && validate(f)) onFile(f);
  }, [onFile]);

  const onChange = (e) => {
    const f = e.target.files[0]; if (f && validate(f)) onFile(f); e.target.value = "";
  };

  return (
    <div>
      <div role="button" tabIndex={0}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)} onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        style={{
          ...glassCard({
            border: dragging ? `2px dashed ${T.primary}` : `1px dashed rgba(124,58,237,0.30)`,
            background: dragging ? T.primaryDim : "rgba(255,255,255,0.55)",
            transition: "all .2s ease",
          }),
          padding: "56px 40px", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", cursor: "pointer",
        }}
      >
        <input ref={inputRef} type="file" accept={ALLOWED_EXT.join(",")} style={{ display: "none" }} onChange={onChange} />
        <div style={{ width: 84, height: 84, borderRadius: "50%", background: T.primaryDim, display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 22 }}>
          <svg width="38" height="38" viewBox="0 0 40 40" fill="none">
            <path d="M20 28V14M20 14L13 21M20 14L27 21" stroke={T.primary} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
            <path d="M7 30c-3-1.5-5-5-5-8.5C2 15 7 9.5 13 9.5c.6 0 1.1.05 1.6.15C16.5 4.5 21.5 1 27 1c7 0 12.5 6 11 13 3 1.5 4 5 3 8" stroke={T.primary} strokeWidth="2.5" strokeLinecap="round"/>
          </svg>
        </div>
        <h2 style={{ margin: "0 0 10px", fontSize: 24, fontWeight: 800, color: T.dark, letterSpacing: "-0.4px" }}>Drag &amp; drop your prescription</h2>
        <p style={{ margin: "0 0 24px", fontSize: 14, color: T.muted, maxWidth: 400, lineHeight: 1.65 }}>
          AI Text Extraction extracts medications, dosages, and patient details automatically.
        </p>
        <button type="button" style={{ ...btnPrimary, fontSize: 14, padding: "13px 34px", pointerEvents: "none" }}>Browse Files</button>
      </div>
      {err && <div style={{ marginTop: 14, padding: "12px 18px", borderRadius: 12, background: T.redBg, border: `1px solid #fca5a5`, fontSize: 13, color: T.red, fontWeight: 600 }}>⚠ {err}</div>}
    </div>
  );
}

// ─── Processing State ─────────────────────────────────────────────────────────
function ProcessingState({ fileName }) {
  const STEPS = [
    { label: "Text Extraction", desc: "Extracting text regions from image…" },
    { label: "Model Parsing", desc: "Structuring medication data…" },
    { label: "NIH RxNav Check", desc: "Looking up interactions & generic names…" },
  ];
  const [active, setActive] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setActive(p => Math.min(p + 1, STEPS.length - 1)), 3000);
    return () => clearInterval(t);
  }, []);

  return (
    <div style={{ ...glassCard(), padding: "52px 40px", textAlign: "center" }}>
      <div style={{ width: 68, height: 68, margin: "0 auto 26px", borderRadius: "50%", border: `3px solid ${T.border}`, borderTop: `3px solid ${T.primary}`, animation: "rxspin 0.85s linear infinite" }} />
      <h3 style={{ margin: "0 0 6px", fontSize: 20, fontWeight: 800, color: T.dark }}>Analysing prescription…</h3>
      <p style={{ margin: "0 0 34px", fontSize: 13, color: T.muted }}>{fileName}</p>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 340, margin: "0 auto" }}>
        {STEPS.map((s, i) => (
          <div key={s.label} style={{ display: "flex", alignItems: "center", gap: 13, padding: "12px 16px", borderRadius: 14, background: i === active ? T.primaryDim : i < active ? T.greenBg : "rgba(255,255,255,0.4)", border: `1px solid ${i === active ? "rgba(124,58,237,0.25)" : i < active ? "#bbf7d0" : T.border}`, transition: "all .4s ease" }}>
            <div style={{ width: 26, height: 26, borderRadius: "50%", flexShrink: 0, background: i < active ? T.green : i === active ? T.primary : T.border, display: "flex", alignItems: "center", justifyContent: "center", transition: "background .4s" }}>
              {i < active ? <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 6l3 3 5-5" stroke="white" strokeWidth="2" strokeLinecap="round"/></svg> : i === active ? <div style={{ width: 7, height: 7, borderRadius: "50%", background: "white", animation: "rxpulse 1s infinite" }} /> : null}
            </div>
            <div style={{ textAlign: "left" }}>
              <p style={{ margin: 0, fontSize: 12, fontWeight: 700, color: i < active ? T.green : i === active ? T.primary : T.faint }}>{s.label}</p>
              <p style={{ margin: 0, fontSize: 11, color: T.muted }}>{s.desc}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── History Panel ────────────────────────────────────────────────────────────
function HistoryView({ onSelectResult }) {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(HISTORY_URL)
      .then(res => res.json())
      .then(data => { setHistory(data.history || []); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  if (loading) return <div style={{ textAlign: "center", padding: 40, color: T.muted }}>Loading history...</div>;

  if (history.length === 0) {
    return (
      <div style={{ ...glassCard(), padding: 50, textAlign: "center" }}>
        <h3 style={{ color: T.dark, margin: "0 0 10px" }}>No History Found</h3>
        <p style={{ color: T.muted, margin: 0 }}>Scans processed during this session will appear here.</p>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <h2 style={{ margin: "0 0 10px", fontSize: 24, fontWeight: 800, color: T.dark }}>Session History</h2>
      {history.map((item, idx) => (
        <div key={item.id || idx} onClick={() => onSelectResult(item)} style={{
          ...glassCard(), padding: "20px 24px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", transition: "transform 0.1s",
        }} onMouseEnter={(e) => e.currentTarget.style.transform = "scale(1.01)"} onMouseLeave={(e) => e.currentTarget.style.transform = "scale(1)"}>
          <div>
            <h4 style={{ margin: "0 0 6px", color: T.dark2, fontSize: 16 }}>{item.filename || "Scanned Document"}</h4>
            <p style={{ margin: 0, color: T.muted, fontSize: 12 }}>{item.timestamp || "Recent"}</p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
             <Pill bg={T.primaryDim} color={T.primary}>{item.identified_drugs?.length || 0} Drugs</Pill>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Results Panel ────────────────────────────────────────────────────────────
function ResultsPanel({ data, fileName, onReset }) {
  const { structured_data: sd, raw_extracted_text: raw, identified_drugs: drugs, drug_interactions: ddi, generic_names: generics } = data;
  const meds = sd?.medications ?? [];
  const [showRaw, setShowRaw] = useState(false);

  const hasRealInteraction = ddi.some(
    d => !d.toLowerCase().startsWith("no known") && !d.toLowerCase().startsWith("at least") && !d.toLowerCase().startsWith("could not")
  );

  function exportJSON() {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement("a"), { href: url, download: "rxlens-report.json" });
    a.click(); URL.revokeObjectURL(url);
  }

  function exportCSV() {
    const rows = [["Drug Name","Dosage","Frequency","Duration"]];
    meds.forEach(m => rows.push([m.drug_name, m.dosage, m.frequency, m.duration ?? ""]));
    const csv  = rows.map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement("a"), { href: url, download: "rxlens-medications.csv" });
    a.click(); URL.revokeObjectURL(url);
  }

  function exportPDF() {
    try {
      const doc = new jsPDF();
      const primaryColor = [124, 58, 237]; // T.primary

      // 1. Report Header
      doc.setFontSize(22);
      doc.setTextColor(15, 23, 42); // T.dark
      doc.text("RxLens Prescription Report", 14, 22);

      doc.setFontSize(10);
      doc.setTextColor(100, 116, 139); // T.muted
      doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 28);
      doc.text(`File: ${fileName || "Unknown"}`, 14, 33);

      let yPos = 45;

      // 2. Patient & Doctor Details
      if (sd?.patient_name || sd?.doctor_name || sd?.hospital_name) {
        doc.setFontSize(14);
        doc.setTextColor(15, 23, 42);
        doc.text("Prescription Details", 14, yPos);
        yPos += 6;

        doc.setFontSize(11);
        doc.setTextColor(71, 85, 105);
        if (sd?.patient_name) { doc.text(`Patient: ${sd.patient_name}`, 14, yPos); yPos += 6; }
        if (sd?.doctor_name) { doc.text(`Doctor: ${sd.doctor_name}`, 14, yPos); yPos += 6; }
        if (sd?.hospital_name) { doc.text(`Hospital / Clinic: ${sd.hospital_name}`, 14, yPos); yPos += 6; }
        yPos += 8;
      }

      // 3. Medications Table
      if (meds && meds.length > 0) {
        doc.setFontSize(14);
        doc.setTextColor(15, 23, 42);
        doc.text("Prescribed Medications", 14, yPos);

        // <-- CHANGED: Now calling autoTable() directly
        autoTable(doc, {
          startY: yPos + 4,
          head: [["Drug Name", "Dosage", "Frequency", "Duration"]],
          body: meds.map(m => [m.drug_name, m.dosage || "—", m.frequency || "Unknown", m.duration || "—"]),
          headStyles: { fillColor: primaryColor },
          styles: { fontSize: 10 },
          margin: { left: 14, right: 14 }
        });
        yPos = doc.lastAutoTable.finalY + 15;
      }

      // 4. Drug-Drug Interactions
      if (ddi && ddi.length > 0) {
        doc.setFontSize(14);
        doc.setTextColor(15, 23, 42);
        doc.text("Drug-Drug Interactions (DDI)", 14, yPos);

        autoTable(doc, {
          startY: yPos + 4,
          head: [["Interaction Alerts"]],
          body: ddi.map(d => [d]),
          headStyles: { fillColor: hasRealInteraction ? [180, 83, 9] : [22, 163, 74] }, // Amber or Green
          styles: { fontSize: 10 },
          margin: { left: 14, right: 14 }
        });
        yPos = doc.lastAutoTable.finalY + 15;
      }

      // 5. Generic Names Table
      if (generics && Object.keys(generics).length > 0) {
        doc.setFontSize(14);
        doc.setTextColor(15, 23, 42);
        doc.text("Active Ingredients (Generic)", 14, yPos);

        autoTable(doc, {
          startY: yPos + 4,
          head: [["Brand Name", "Generic Name"]],
          body: Object.entries(generics).map(([brand, generic]) => [brand, generic]),
          headStyles: { fillColor: [71, 85, 105] }, // Slate color
          styles: { fontSize: 10 },
          margin: { left: 14, right: 14 }
        });
      }

      // Trigger the file download
      doc.save(`RxLens_Report_${fileName ? fileName.split('.')[0] : 'export'}.pdf`);

    } catch (err) {
      console.error("PDF Generation Error: ", err);
      alert("Something went wrong while creating the PDF! Check the console.");
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 26 }}>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 14 }}>
        <div>
          <button className="no-print" onClick={onReset} style={{
            background: "none", border: "none", cursor: "pointer", padding: 0, fontSize: 12, color: T.primary, fontWeight: 700, letterSpacing: "0.6px", textTransform: "uppercase", display: "flex", alignItems: "center", gap: 5, marginBottom: 8,
          }}>← New Scan</button>
          <h1 style={{ margin: "0 0 5px", fontSize: 32, fontWeight: 800, color: T.dark, letterSpacing: "-0.6px" }}>Analysis Results</h1>
          <p style={{ margin: 0, fontSize: 13, color: T.muted }}>{fileName}</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {hasRealInteraction && <Pill bg={T.amberBg} color={T.amber}>⚠ Interactions found</Pill>}
          <Pill bg={T.greenBg} color={T.green}>{meds.length} drug{meds.length !== 1 ? "s" : ""} extracted</Pill>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 22 }}>
        {/* ── LEFT ── */}
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          {(sd?.patient_name || sd?.doctor_name || sd?.hospital_name) && (
            <div style={{ ...glassCard(), padding: 30 }}>
              <SectionHead icon="🏥" title="Prescription Details" />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px 20px", marginTop: 18 }}>
                {[["Patient", sd.patient_name], ["Doctor", sd.doctor_name], ["Hospital", sd.hospital_name]].map(([label, val]) => val ? (
                  <div key={label}>
                    <p style={{ margin: "0 0 3px", fontSize: 10, color: T.faint, fontWeight: 700, letterSpacing: "0.9px", textTransform: "uppercase" }}>{label}</p>
                    <p style={{ margin: 0, fontSize: 15, fontWeight: 600, color: T.dark2 }}>{val}</p>
                  </div>
                ) : null)}
              </div>
            </div>
          )}

          {drugs.length > 0 && (
            <div className="no-print" style={{ ...glassCard(), padding: 30 }}>
              <SectionHead icon="🔍" title="Identified Drugs" />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 16 }}>
                {drugs.map(d => <span key={d} style={{ background: T.primaryDim, color: T.primary, borderRadius: 9999, padding: "6px 14px", fontSize: 13, fontWeight: 600 }}>{d}</span>)}
              </div>
            </div>
          )}

          <div className="no-print" style={{ ...glassCard({ background: "rgba(248,250,252,0.82)" }), padding: 30 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <SectionHead icon="📄" title="Raw OCR Text" />
              <button onClick={() => setShowRaw(v => !v)} style={{ background: "none", border: `1px solid ${T.border}`, borderRadius: 9999, padding: "5px 14px", fontSize: 11, fontWeight: 700, color: T.slate, cursor: "pointer" }}>{showRaw ? "Hide" : "Show"}</button>
            </div>
            {showRaw && <pre style={{ marginTop: 16, padding: 14, background: "rgba(15,23,42,0.04)", border: `1px solid ${T.border}`, borderRadius: 10, fontSize: 11.5, lineHeight: 1.7, color: T.slate, overflowX: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 260, overflowY: "auto", fontFamily: "'Courier New', monospace" }}>{raw}</pre>}
          </div>
        </div>

        {/* ── RIGHT ── */}
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ ...glassCard(), padding: 30 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
              <SectionHead icon="💊" title="Prescribed Medications" />
            </div>
            {meds.length === 0 ? <p style={{ color: T.faint, fontSize: 13, fontStyle: "italic" }}>No medications extracted.</p> : (
              <div style={{ border: `1px solid ${T.border}`, borderRadius: 14, overflow: "hidden" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ background: "#f8fafc" }}>
                      {["Drug Name","Dosage","Frequency","Duration"].map(h => <th key={h} style={{ padding: "11px 14px", textAlign: "left", fontSize: 10, fontWeight: 700, color: T.faint, letterSpacing: "0.9px", textTransform: "uppercase", borderBottom: `1px solid ${T.border}` }}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {meds.map((m, i) => (
                      <tr key={i} style={{ background: i % 2 === 0 ? "white" : "#fafafa", borderBottom: i < meds.length - 1 ? `1px solid ${T.border}` : "none" }}>
                        <td style={{ padding: "12px 14px", fontWeight: 600, fontSize: 13, color: T.dark2 }}>{m.drug_name}</td>
                        <td style={{ padding: "12px 14px", fontSize: 13, color: T.slate }}>{m.dosage || "—"}</td>
                        <td style={{ padding: "12px 14px", fontSize: 13, color: T.slate }}>{m.frequency || "Unknown"}</td>
                        <td style={{ padding: "12px 14px", fontSize: 13, color: T.slate }}>{m.duration || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div style={{ ...glassCard({ background: hasRealInteraction ? T.amberBg : "rgba(240,253,244,0.88)", border: `1px solid ${hasRealInteraction ? T.amberBorder : "#bbf7d0"}` }), padding: 30 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <SectionHead icon={hasRealInteraction ? "⚠️" : "✅"} title="Drug–Drug Interactions" />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
              {ddi.map((d, i) => <div key={i} style={{ padding: "11px 14px", borderRadius: 10, background: hasRealInteraction ? "rgba(255,251,235,0.92)" : "rgba(240,253,244,0.82)", border: `1px solid ${hasRealInteraction ? "rgba(253,230,138,0.6)" : "#bbf7d0"}`, fontSize: 12.5, lineHeight: 1.6, color: hasRealInteraction ? "#78350f" : T.green }}>{d}</div>)}
            </div>
          </div>

          {/* NEW: Generics Tab */}
          {generics && Object.keys(generics).length > 0 && (
            <div style={{ ...glassCard(), padding: 30 }}>
              <div style={{ display: "flex", alignItems: "center", marginBottom: 16 }}>
                <SectionHead icon="🧪" title="Active Ingredients (Generic)" />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {Object.entries(generics).map(([brand, generic]) => (
                  <div key={brand} style={{ display: "flex", justifyContent: "space-between", padding: "10px 14px", borderRadius: 8, background: "rgba(248,250,252,0.8)", border: `1px solid ${T.border}`, fontSize: 13 }}>
                    <span style={{ fontWeight: 600, color: T.slate }}>{brand}</span>
                    <span style={{ color: T.primary, fontWeight: 700 }}>{generic}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 6, borderTop: `1px solid ${T.border}`, flexWrap: "wrap" }}>
        <button onClick={onReset} style={btnGhost}>Scan Another</button>
        <button onClick={exportCSV} style={{ ...btnGhost, borderColor: T.greenBg, color: T.green }}>Export CSV</button>
        <button onClick={exportJSON} style={btnGhost}>Export JSON</button>
        <button onClick={exportPDF} style={btnPrimary}>Save as PDF</button>
      </div>
    </div>
  );
}

function SectionHead({ icon, title }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ fontSize: 18 }}>{icon}</span><span style={{ fontWeight: 800, fontSize: 15, color: T.dark2 }}>{title}</span>
    </div>
  );
}

function FeatureStrip() {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 18, marginTop: 28 }}>
      {[
        { icon: "⚡", title: "Extracting Text", desc: "Microsoft's vision-language model extracts every character with spatial precision." },
        { icon: "🧠", title: "LLM Parsing", desc: "On-device LLM parses raw text into validated JSON — zero data leaves your server." },
        { icon: "🔗", title: "NIH RxNav", desc: "Live lookup against the National Library of Medicine for DDI and generic names." },
      ].map(f => (
        <div key={f.title} style={{ ...glassCard({ borderRadius: 18 }), padding: "22px 24px" }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, background: T.primaryDim, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, marginBottom: 12 }}>{f.icon}</div>
          <p style={{ margin: "0 0 5px", fontWeight: 800, fontSize: 14, color: T.dark }}>{f.title}</p>
          <p style={{ margin: 0, fontSize: 12.5, color: T.muted, lineHeight: 1.6 }}>{f.desc}</p>
        </div>
      ))}
    </div>
  );
}

function ErrorBanner({ message, onRetry }) {
    // Component remains exactly the same as provided initially
    return (
        <div style={{ background: T.redBg, border: "1px solid #fca5a5", borderRadius: 20, padding: "26px 30px", display: "flex", gap: 16, alignItems: "flex-start" }}>
          <div style={{ width: 40, height: 40, borderRadius: "50%", background: "#fee2e2", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M9 6v4M9 12.5h.01M3 15h12L9 3 3 15z" stroke={T.red} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <div style={{ flex: 1 }}>
            <p style={{ margin: "0 0 5px", fontWeight: 700, fontSize: 15, color: T.red }}>Processing failed</p>
            <p style={{ margin: "0 0 16px", fontSize: 13, color: "#9f1239", lineHeight: 1.5 }}>{message}</p>
            <button onClick={onRetry} style={{ ...btnPrimary, background: T.red, boxShadow: "none", fontSize: 13, padding: "9px 20px" }}>Try Again</button>
          </div>
        </div>
      );
}

// ─── Root App ─────────────────────────────────────────────────────────────────
export default function RxLensApp() {
  const [phase, setPhase]   = useState("upload");   // upload | processing | results | error | history
  const [file,  setFile]    = useState(null);
  const [result, setResult] = useState(null);
  const [error,  setError]  = useState("");
  const [apiOk,  setApiOk]  = useState(null);

  useEffect(() => {
    fetch(HEALTH_URL).then(r => setApiOk(r.ok)).catch(() => setApiOk(false));
  }, []);

  const reset = useCallback(() => { setPhase("upload"); setFile(null); setResult(null); setError(""); }, []);

  // Navigate to history
  const showHistory = useCallback(() => { setPhase("history"); setFile(null); setResult(null); setError(""); }, []);

  // When a history item is clicked, view its results
  const loadHistoryResult = useCallback((pastResult) => {
      setResult(pastResult);
      setFile({ name: pastResult.filename || "History Record" });
      setPhase("results");
  }, []);

  const handleFile = useCallback(async (f) => {
    setFile(f); setPhase("processing"); setError("");
    const body = new FormData(); body.append("file", f);
    try {
      const res = await fetch(UPLOAD_URL, { method: "POST", body });
      if (!res.ok) { let msg = `Server returned ${res.status}`; try { msg = (await res.json()).detail ?? msg; } catch (_) {} throw new Error(msg); }
      const data = await res.json(); setResult(data); setPhase("results");
    } catch (err) { setError(err.message ?? "An unexpected error occurred."); setPhase("error"); }
  }, []);

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');
        *, *::before, *::after { box-sizing: border-box; }
        body { margin: 0; padding: 0; font-family: 'Manrope', sans-serif; -webkit-font-smoothing: antialiased; }
        button, input { font-family: inherit; }
        :focus-visible { outline: 2px solid ${T.primary}; outline-offset: 3px; }

        /* --- UPGRADED PRINT STYLES FOR PDF EXPORT --- */
        @media print {
          .no-print { display: none !important; }

          /* 1. Force the browser to render backgrounds and pill colors */
          body, html {
            background: white !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }

          /* 2. Break the "1-Page Limit" by removing the 100vh restriction */
          div[style*="min-height: 100vh"] {
             min-height: auto !important;
             background: white !important;
          }

          main { padding: 0 !important; max-width: 100% !important; }

          /* 3. Stack the 2-column grid into 1 column so text doesn't get chopped horizontally */
          div[style*="grid-template-columns: 1fr 1fr"] {
            display: flex !important;
            flex-direction: column !important;
            gap: 20px !important;
          }

          /* 4. Prevent cards from splitting in half across page breaks */
          div[style*="border-radius: 24"] {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
            box-shadow: none !important; /* Shadows look messy in PDFs */
            border: 1px solid #e2e8f0 !important;
          }

          @page { margin: 15mm; }
        }
      `}</style>

      <div style={{ minHeight: "100vh", background: "linear-gradient(140deg, #f9fafb 0%, #f3e8ff 58%, #ede9fe 100%)" }}>
        <Header apiOk={apiOk} onReset={reset} onShowHistory={showHistory} currentPhase={phase} />

        <main style={{ maxWidth: 1080, margin: "0 auto", padding: "40px 20px 80px" }}>
          {phase === "upload" && (
            <div style={{ textAlign: "center", marginBottom: 38 }}>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 8, background: T.primaryDim, borderRadius: 9999, padding: "5px 16px", marginBottom: 16 }}>
                <div style={{ width: 5, height: 5, borderRadius: "50%", background: T.primary }} />
                <span style={{ fontSize: 11, fontWeight: 700, color: T.primary, letterSpacing: "0.8px", textTransform: "uppercase" }}>Text Extraction · LLM Parsing · NIH RxNav</span>
              </div>
              <h1 style={{ margin: "0 0 12px", fontSize: 48, fontWeight: 800, color: T.dark, letterSpacing: "-0.9px", lineHeight: 1.1 }}>Prescription Digitization</h1>
              <p style={{ margin: "0 auto", fontSize: 16, color: T.muted, maxWidth: 500, lineHeight: 1.65 }}>Upload any handwritten or printed prescription. Our private AI pipeline extracts medications, validates structure, and flags drug–drug interactions in seconds.</p>
            </div>
          )}

          {phase === "upload"     && <UploadZone onFile={handleFile} />}
          {phase === "processing" && <ProcessingState fileName={file?.name ?? ""} />}
          {phase === "history"    && <HistoryView onSelectResult={loadHistoryResult} />}
          {phase === "results"    && result && <ResultsPanel data={result} fileName={file?.name ?? ""} onReset={reset} />}
          {phase === "error"      && <ErrorBanner message={error} onRetry={reset} />}

          {phase === "upload" && <FeatureStrip />}
        </main>

        <footer className="no-print" style={{ borderTop: `1px solid ${T.border}`, padding: "18px 40px", display: "flex", justifyContent: "space-between", alignItems: "center", background: "rgba(255,255,255,0.5)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)", flexWrap: "wrap", gap: 10 }}>
          <span style={{ fontSize: 11, color: T.faint, fontWeight: 700, letterSpacing: "0.8px", textTransform: "uppercase" }}>© 2026 RxLens · HIPAA-Compliant Infrastructure</span>
          <span style={{ fontSize: 11, color: T.faint, fontWeight: 600 }}>API: {API_BASE}</span>
        </footer>
      </div>
    </>
  );
}