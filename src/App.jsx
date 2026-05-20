import React, { useState, useEffect, useMemo } from "react";

// ─── UTILITY HELPERS ──────────────────────────────────────────────────────────
const uid = () => Math.random().toString(36).slice(2, 10);
const fmt = (n) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const fmtDate = (d) => d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const today = () => new Date().toISOString().slice(0, 10);

// ─── PERSISTENT STORAGE (artifact-safe) ──────────────────────────────────────
const save = async (key, val) => { try { await window.storage?.set(key, JSON.stringify(val)); } catch(e){} };
const load = async (key, fallback) => {
  try { const r = await window.storage?.get(key); return r?.value ? JSON.parse(r.value) : fallback; } catch(e){ return fallback; }
};

// ─── DYNAMIC DUE DATE ENGINE ──────────────────────────────────────────────────
const calculateDueDate = (billDateStr, discountPct) => {
  const d = new Date(billDateStr);
  const pct = parseFloat(discountPct) || 0;
  let daysAdded = 120;
  if (pct >= 7) daysAdded = 7;
  else if (pct >= 6) daysAdded = 30;
  else if (pct >= 5) daysAdded = 45;
  else if (pct >= 3) daysAdded = 60;
  d.setDate(d.getDate() + daysAdded);
  return d;
};

const isOverdue = (billDateStr, discountPct) => new Date() > calculateDueDate(billDateStr, discountPct);

const paymentQuarter = (dateStr) => {
  const d = new Date(dateStr);
  const m = d.getMonth() + 1;
  const y = d.getFullYear();
  if (m >= 10) return { label: `Jan ${y+1}`, year: y+1, month: 1 };
  if (m <= 3)  return { label: `Apr ${y}`,   year: y,   month: 4 };
  if (m <= 6)  return { label: `Jul ${y}`,   year: y,   month: 7 };
  return       { label: `Oct ${y}`,   year: y,   month: 10 };
};

// ─── MATH ENGINE ──────────────────────────────────────────────────────────────
const calcFabric = (f) => {
  const mtr = parseFloat(f.mtr) || 0;
  const foldPct = parseFloat(f.fold) || 100;
  const rate = parseFloat(f.rate) || 0;
  const finalMtr = mtr * (foldPct / 100);
  const amount = finalMtr * rate;
  return { finalMtr, amount };
};

const calcBillTotals = (fabrics, discountPct) => {
  const rows = (fabrics || []).map(calcFabric);
  const grossAmount = rows.reduce((s, r) => s + r.amount, 0);
  const totalMeters = (fabrics || []).reduce((s, f) => s + (parseFloat(f.mtr)||0), 0);
  const totalFinalMeters = rows.reduce((s, r) => s + r.finalMtr, 0);
  const disc = parseFloat(discountPct) || 0;
  const amountWithoutTax = grossAmount - (disc / 100) * grossAmount;
  const finalAmount = amountWithoutTax * 1.05;
  const commission = finalAmount * 0.01;
  return { grossAmount, amountWithoutTax, finalAmount, commission, rows, totalMeters, totalFinalMeters };
};

const fmtPayMode = (pi) => {
  if (!pi) return "—";
  if (pi.mode === "cash") return "Cash";
  if (pi.mode === "cheque") return `Cheque${pi.chqNo ? " #"+pi.chqNo : ""}`;
  if (pi.mode === "online") return `${pi.onlineType||"Online"}${pi.onlineRef ? " "+pi.onlineRef : ""}`;
  return pi.mode;
};

// ─── CSV EXPORT ENGINE ────────────────────────────────────────────────────────
const escapeCSV = (val) => {
  const str = String(val ?? "");
  return str.includes(",") || str.includes('"') || str.includes("\n")
    ? `"${str.replace(/"/g, '""')}"` : str;
};

const buildCSV = (headers, rows) => {
  const head = headers.map(escapeCSV).join(",");
  const body = rows.map(r => r.map(escapeCSV).join(",")).join("\n");
  return `${head}\n${body}`;
};

const downloadCSV = (filename, csv) => {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
};

const exportBillsCSV = (bills, suppliers, customers) => {
  const headers = [
    "Bill No", "Date", "Supplier", "Customer",
    "Gross Amount (₹)", "Discount %", "Ex-Tax Amount (₹)", "GST 5% (₹)",
    "Final Amount (₹)", "Commission (₹)",
    "Status", "Payment Date", "Payment Mode",
    "Due Date", "Overdue?", "Fabric Items"
  ];
  const rows = bills.map(b => {
    const sup = suppliers.find(s => s.id === b.supplierId)?.name || "—";
    const cus = customers.find(c => c.id === b.customerId)?.name || "—";
    const t = calcBillTotals(b.fabrics, b.discountPct);
    const dueDate = calculateDueDate(b.date, b.discountPct);
    const fabricSummary = (b.fabrics || []).map(f => `${f.name||"Fabric"} ${f.mtr||0}mtr@₹${f.rate||0}`).join("; ");
    return [
      b.billNo, fmtDate(b.date), sup, cus,
      t.grossAmount.toFixed(2), b.discountPct || 0,
      t.amountWithoutTax.toFixed(2), (t.finalAmount - t.amountWithoutTax).toFixed(2),
      t.finalAmount.toFixed(2), t.commission.toFixed(2),
      b.paid ? "Paid" : "Pending",
      b.paymentDate ? fmtDate(b.paymentDate) : "—",
      fmtPayMode(b.paymentInfo),
      fmtDate(dueDate),
      (!b.paid && isOverdue(b.date, b.discountPct)) ? "Yes" : "No",
      fabricSummary
    ];
  });
  downloadCSV(`FabricLedger_Bills_${today()}.csv`, buildCSV(headers, rows));
};

const exportFabricsCSV = (bills, suppliers, customers) => {
  const headers = [
    "Bill No", "Bill Date", "Supplier", "Customer",
    "Fabric Name", "Panna", "Actual Meters", "Fold %",
    "Final Meters", "Rate (₹)", "Amount (₹)"
  ];
  const rows = [];
  bills.forEach(b => {
    const sup = suppliers.find(s => s.id === b.supplierId)?.name || "—";
    const cus = customers.find(c => c.id === b.customerId)?.name || "—";
    (b.fabrics || []).forEach(f => {
      const c = calcFabric(f);
      rows.push([
        b.billNo, fmtDate(b.date), sup, cus,
        f.name || "—", f.panna || "—",
        f.mtr || 0, f.fold || 100,
        c.finalMtr.toFixed(2), f.rate || 0,
        c.amount.toFixed(2)
      ]);
    });
  });
  downloadCSV(`FabricLedger_Fabrics_${today()}.csv`, buildCSV(headers, rows));
};

const exportPaymentsCSV = (bills, customers) => {
  const paid = bills.filter(b => b.paid);
  const headers = [
    "Bill No", "Bill Date", "Customer",
    "Final Amount (₹)", "Commission (₹)",
    "Payment Date", "Payment Mode", "Payout Quarter"
  ];
  const rows = paid.map(b => {
    const cus = customers.find(c => c.id === b.customerId)?.name || "—";
    const t = calcBillTotals(b.fabrics, b.discountPct);
    return [
      b.billNo, fmtDate(b.date), cus,
      t.finalAmount.toFixed(2), t.commission.toFixed(2),
      fmtDate(b.paymentDate), fmtPayMode(b.paymentInfo),
      paymentQuarter(b.paymentDate).label
    ];
  });
  downloadCSV(`FabricLedger_Payments_${today()}.csv`, buildCSV(headers, rows));
};

const exportCommissionCSV = (bills, debitNotes) => {
  const headers = [
    "Payout Quarter", "Bill No", "Payment Date",
    "Bill Amount (₹)", "Commission Earned (₹)",
    "Debit Note Deductions (₹)", "Net Commission (₹)"
  ];
  const byQ = {};
  bills.filter(b => b.paid && b.paymentDate).forEach(b => {
    const q = paymentQuarter(b.paymentDate);
    const key = `${q.year}-${q.month}`;
    if (!byQ[key]) byQ[key] = { label: q.label, bills: [], deductions: 0 };
    byQ[key].bills.push(b);
  });
  (debitNotes || []).forEach(dn => {
    const q = paymentQuarter(dn.date);
    const key = `${q.year}-${q.month}`;
    if (!byQ[key]) byQ[key] = { label: q.label, bills: [], deductions: 0 };
    byQ[key].deductions += (parseFloat(dn.amount) || 0) * 0.01;
  });

  const rows = [];
  Object.values(byQ).sort((a,b) => b.label.localeCompare(a.label)).forEach(row => {
    const totalComm = row.bills.reduce((s,b) => s + calcBillTotals(b.fabrics, b.discountPct).commission, 0);
    const net = Math.max(0, totalComm - row.deductions);
    row.bills.forEach((b, i) => {
      const t = calcBillTotals(b.fabrics, b.discountPct);
      rows.push([
        row.label, b.billNo, fmtDate(b.paymentDate),
        t.finalAmount.toFixed(2), t.commission.toFixed(2),
        i === 0 ? row.deductions.toFixed(2) : "",
        i === 0 ? net.toFixed(2) : ""
      ]);
    });
    if (row.bills.length === 0) {
      rows.push([row.label, "—", "—", "0.00", "0.00", row.deductions.toFixed(2), "0.00"]);
    }
  });
  downloadCSV(`FabricLedger_Commission_${today()}.csv`, buildCSV(headers, rows));
};

const exportChallansCSV = (challans, suppliers, customers) => {
  const headers = [
    "Order/Challan No", "Date", "Supplier", "Customer",
    "Status", "Fabric Name", "Panna", "Colors", "Mtrs/Color",
    "Total Expected Mtrs", "Agreed Rate (₹)"
  ];
  const rows = [];
  challans.forEach(c => {
    const sup = suppliers.find(s => s.id === c.supplierId)?.name || "—";
    const cus = customers.find(cu => cu.id === c.customerId)?.name || "—";
    (c.fabrics || []).forEach(f => {
      rows.push([
        c.challanNo || "—", fmtDate(c.date), sup, cus,
        c.status === "billed" ? "Billed" : "Pending",
        f.name || "—", f.panna || "—",
        f.colors || 0, f.mtrPerColor || 0,
        ((parseFloat(f.colors)||0) * (parseFloat(f.mtrPerColor)||0)),
        f.rate || 0
      ]);
    });
  });
  downloadCSV(`FabricLedger_Orders_${today()}.csv`, buildCSV(headers, rows));
};

// ─── MOBILE THEME & CSS ───────────────────────────────────────────────────────
const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Syne:wght@400;500;600;700&family=Instrument+Sans:wght@400;500;600&display=swap');
  :root {
    --bg: #0d0f12; --surface: #14171c; --surface2: #1c2028; --surface3: #242832;
    --border: rgba(255,255,255,0.07); --border2: rgba(255,255,255,0.12);
    --text: #e8e9eb; --text2: #8a8f9a; --text3: #5a5f6a;
    --accent: #f0a500; --accentBg: rgba(240,165,0,0.15);
    --green: #2ecc8a; --greenBg: rgba(46,204,138,0.15);
    --red: #e05555; --redBg: rgba(224,85,85,0.15);
    --blue: #5b9cf6; --blueBg: rgba(91,156,246,0.15);
    --teal: #2ec4b6; --tealBg: rgba(46,196,182,0.15);
    --purple: #a78bfa; --purpleBg: rgba(167,139,250,0.15);
  }
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
  body { background: var(--bg); color: var(--text); font-family: 'Instrument Sans', sans-serif; font-size: 15px; padding-bottom: 90px; }
  h1,h2,h3,h4 { font-family: 'Syne', sans-serif; }
  input, select, textarea { font-family: 'Instrument Sans', sans-serif; font-size: 15px; background: var(--surface3); color: var(--text); border: 1px solid var(--border2); border-radius: 12px; padding: 12px 14px; width: 100%; outline: none; }
  input:focus, select:focus, textarea:focus { border-color: var(--accent); }
  button { font-family: 'Syne', sans-serif; cursor: pointer; border: none; border-radius: 10px; padding: 12px 18px; font-size: 14px; font-weight: 600; text-align: center; width: 100%; transition: opacity 0.1s; }
  button:active { opacity: 0.7; }
  .btn-primary { background: var(--accent); color: #000; }
  .btn-ghost { background: var(--surface3); color: var(--text); }
  .btn-danger { background: var(--redBg); color: var(--red); }
  .btn-sm { padding: 8px 12px; font-size: 13px; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 20px; font-size: 11px; font-weight: 700; font-family: 'Syne', sans-serif; text-transform: uppercase; letter-spacing: 0.05em; }
  .badge-green { background: var(--greenBg); color: var(--green); }
  .badge-red { background: var(--redBg); color: var(--red); }
  .badge-amber { background: var(--accentBg); color: var(--accent); }
  .badge-blue { background: var(--blueBg); color: var(--blue); }
  .mobile-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 16px; margin-bottom: 12px; }
  .card-row { display: flex; justify-content: space-between; margin-bottom: 8px; align-items: center;}
  .card-label { font-size: 12px; color: var(--text3); text-transform: uppercase; font-family: 'Syne'; font-weight: 600; letter-spacing: 0.05em; }
  .card-value { font-size: 15px; color: var(--text); font-weight: 500; }
  @keyframes slideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
  @keyframes fadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
  .csv-option { background: var(--surface2); border: 1px solid var(--border); border-radius: 14px; padding: 16px; margin-bottom: 10px; cursor: pointer; transition: border-color 0.15s, background 0.15s; display: flex; align-items: center; gap: 14px; }
  .csv-option:hover { border-color: var(--border2); background: var(--surface3); }
  .csv-option.selected { border-color: var(--accent); background: var(--accentBg); }
  .csv-icon { width: 40px; height: 40px; border-radius: 10px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 18px; }
`;

// ─── UI COMPONENTS ────────────────────────────────────────────────────────────
function Modal({ title, onClose, children }) {
  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.8)", zIndex:1000, display:"flex", alignItems:"flex-end" }} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background:"var(--surface)", borderTopLeftRadius:"24px", borderTopRightRadius:"24px", width:"100%", maxHeight:"90vh", overflow:"auto", padding:"24px", borderTop:"1px solid var(--border2)", animation:"slideUp 0.3s ease-out", display:"flex", flexDirection:"column" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"20px", position:"sticky", top:"-24px", paddingTop:"24px", background:"var(--surface)", zIndex:10, paddingBottom:"16px", borderBottom:"1px solid var(--border)" }}>
          <h3 style={{ fontSize:"20px", margin:0 }}>{title}</h3>
          <button onClick={onClose} style={{ background:"var(--surface3)", color:"var(--text)", width:"36px", height:"36px", borderRadius:"18px", padding:0, display:"flex", alignItems:"center", justifyContent:"center" }}>✕</button>
        </div>
        <div>{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children, hint }) {
  return (
    <div style={{ marginBottom:"16px" }}>
      <label style={{ display:"block", fontSize:"12px", fontWeight:600, fontFamily:"Syne,sans-serif", color:"var(--text2)", textTransform:"uppercase", letterSpacing:"0.06em", marginBottom:"6px" }}>{label}</label>
      {children}
      {hint && <div style={{ fontSize:"12px", color:"var(--text3)", marginTop:"4px" }}>{hint}</div>}
    </div>
  );
}

// ─── CSV EXPORT MODAL ─────────────────────────────────────────────────────────
const CSV_OPTIONS = [
  {
    id: "bills",
    icon: "🧾",
    color: "var(--accentBg)",
    iconColor: "var(--accent)",
    label: "Bills Summary",
    desc: "All bills with amounts, discount, GST, commission, due dates & payment status",
    count: (data) => `${data.bills.length} bills`
  },
  {
    id: "fabrics",
    icon: "🧵",
    color: "var(--tealBg)",
    iconColor: "var(--teal)",
    label: "Fabric Line Items",
    desc: "Every fabric row across all bills — meters, fold, rate, amount",
    count: (data) => `${data.bills.reduce((s,b)=>s+(b.fabrics?.length||0),0)} fabric rows`
  },
  {
    id: "payments",
    icon: "💳",
    color: "var(--greenBg)",
    iconColor: "var(--green)",
    label: "Payment History",
    desc: "All received payments with dates, modes and payout quarters",
    count: (data) => `${data.bills.filter(b=>b.paid).length} paid bills`
  },
  {
    id: "commission",
    icon: "💰",
    color: "var(--purpleBg)",
    iconColor: "var(--purple)",
    label: "Commission & Payouts",
    desc: "Commission by payout quarter with debit note deductions and net totals",
    count: (data) => `${data.bills.filter(b=>b.paid).length} bills + ${data.debitNotes.length} debit notes`
  },
  {
    id: "challans",
    icon: "📋",
    color: "var(--blueBg)",
    iconColor: "var(--blue)",
    label: "Orders / Challans",
    desc: "All orders with fabric details, expected meters and billing status",
    count: (data) => `${data.challans.length} orders`
  },
];

function CSVExportModal({ onClose, bills, challans, debitNotes, suppliers, customers }) {
  const [selected, setSelected] = useState([]);
  const [done, setDone] = useState(false);

  const data = { bills, challans, debitNotes, suppliers, customers };

  const toggle = (id) => setSelected(prev => prev.includes(id) ? prev.filter(x=>x!==id) : [...prev, id]);

  const handleExport = () => {
    if (selected.includes("bills"))      exportBillsCSV(bills, suppliers, customers);
    if (selected.includes("fabrics"))    exportFabricsCSV(bills, suppliers, customers);
    if (selected.includes("payments"))   exportPaymentsCSV(bills, customers);
    if (selected.includes("commission")) exportCommissionCSV(bills, debitNotes);
    if (selected.includes("challans"))   exportChallansCSV(challans, suppliers, customers);
    setDone(true);
    setTimeout(() => onClose(), 1400);
  };

  return (
    <Modal title="Export to CSV" onClose={onClose}>
      {!done ? (
        <>
          <p style={{ color:"var(--text2)", fontSize:"14px", marginBottom:"20px", lineHeight:"1.5" }}>
            Select one or more datasets to download. Each exports as a separate <code style={{ background:"var(--surface3)", padding:"2px 6px", borderRadius:"4px", fontSize:"12px" }}>.csv</code> file.
          </p>

          {CSV_OPTIONS.map(opt => {
            const active = selected.includes(opt.id);
            return (
              <div key={opt.id} className={`csv-option${active ? " selected" : ""}`} onClick={() => toggle(opt.id)}>
                <div className="csv-icon" style={{ background: opt.color }}>
                  <span>{opt.icon}</span>
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"2px" }}>
                    <span style={{ fontFamily:"Syne", fontWeight:700, fontSize:"14px", color: active ? "var(--accent)" : "var(--text)" }}>{opt.label}</span>
                    <span style={{ fontSize:"11px", color:"var(--text3)", flexShrink:0, marginLeft:"8px" }}>{opt.count(data)}</span>
                  </div>
                  <div style={{ fontSize:"12px", color:"var(--text2)", lineHeight:"1.4" }}>{opt.desc}</div>
                </div>
                <div style={{ width:"20px", height:"20px", borderRadius:"6px", border:`2px solid ${active ? "var(--accent)" : "var(--border2)"}`, background: active ? "var(--accent)" : "transparent", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>
                  {active && <span style={{ color:"#000", fontSize:"12px", fontWeight:900 }}>✓</span>}
                </div>
              </div>
            );
          })}

          <div style={{ display:"flex", gap:"10px", marginTop:"24px" }}>
            <button className="btn-ghost" style={{ flex:1 }} onClick={() => setSelected(CSV_OPTIONS.map(o=>o.id))}>Select All</button>
            <button className="btn-ghost" style={{ flex:1 }} onClick={() => setSelected([])}>Clear</button>
          </div>

          <button
            className="btn-primary"
            style={{ marginTop:"12px", opacity: selected.length === 0 ? 0.4 : 1 }}
            disabled={selected.length === 0}
            onClick={handleExport}
          >
            ↓ Download {selected.length > 0 ? `${selected.length} File${selected.length>1?"s":""}` : ""}
          </button>
        </>
      ) : (
        <div style={{ textAlign:"center", padding:"40px 20px", animation:"fadeIn 0.3s ease-out" }}>
          <div style={{ fontSize:"48px", marginBottom:"16px" }}>✅</div>
          <h3 style={{ fontSize:"20px", marginBottom:"8px" }}>Exported!</h3>
          <p style={{ color:"var(--text2)", fontSize:"14px" }}>Your CSV files have been downloaded.</p>
        </div>
      )}
    </Modal>
  );
}

// ─── SVG ICONS ────────────────────────────────────────────────────────────────
const Icons = {
  Home: () => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>,
  Bill: () => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/></svg>,
  Ledger: () => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="16" height="20" x="4" y="2" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/></svg>,
  Payout: () => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v20"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>,
  Users: () => <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
  Download: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>,
};

// ─── BOTTOM NAVIGATION ────────────────────────────────────────────────────────
const NAV = [
  { id:"dashboard", icon: Icons.Home, label:"Home" },
  { id:"bills", icon: Icons.Bill, label:"Sales" },
  { id:"payments", icon: Icons.Ledger, label:"Ledger" },
  { id:"commission", icon: Icons.Payout, label:"Payouts" },
  { id:"parties", icon: Icons.Users, label:"Parties" },
];

function BottomNav({ page, setPage, alerts }) {
  return (
    <div style={{ position:"fixed", bottom:0, left:0, right:0, background:"rgba(20, 23, 28, 0.95)", backdropFilter:"blur(10px)", borderTop:"1px solid var(--border)", display:"flex", justifyContent:"space-around", padding:"12px 8px 24px", zIndex:900 }}>
      {NAV.map(n => {
        const active = page === n.id;
        return (
          <div key={n.id} onClick={() => setPage(n.id)} style={{ display:"flex", flexDirection:"column", alignItems:"center", flex:1, cursor:"pointer", color: active ? "var(--accent)" : "var(--text3)" }}>
            <div style={{ position:"relative", marginBottom:"4px" }}>
              <n.icon />
              {n.id === "dashboard" && alerts > 0 && (
                <span style={{ position:"absolute", top:-4, right:-8, background:"var(--red)", color:"#fff", fontSize:"10px", fontWeight:700, borderRadius:"10px", padding:"2px 6px" }}>{alerts}</span>
              )}
            </div>
            <span style={{ fontSize:"11px", fontFamily:"Syne", fontWeight: active ? 600 : 400 }}>{n.label}</span>
          </div>
        );
      })}
    </div>
  );
}

// ─── FORMS & MODALS ───────────────────────────────────────────────────────────
const EMPTY_FABRIC = { id:"", name:"", panna:"", mtr:"", fold:"100", rate:"" };
const EMPTY_ORDER_FABRIC = { id:"", name:"", panna:"", colors:"", mtrPerColor:"", rate:"" };

function ChallanFormModal({ challan, suppliers, customers, onSave, onClose }) {
  const isEdit = !!challan;
  const [form, setForm] = useState(challan || {
    id: uid(), date: today(), challanNo: "", supplierId: "", customerId: "",
    status: "pending", fabrics: [{ ...EMPTY_ORDER_FABRIC, id: uid() }]
  });

  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));
  const addFabric = () => setForm(p => ({ ...p, fabrics: [...p.fabrics, { ...EMPTY_ORDER_FABRIC, id: uid() }] }));
  const updateFabric = (id, k, v) => setForm(p => ({ ...p, fabrics: p.fabrics.map(f => f.id === id ? { ...f, [k]: v } : f) }));
  const removeFabric = (id) => setForm(p => ({ ...p, fabrics: p.fabrics.filter(f => f.id !== id) }));

  return (
    <Modal title={isEdit ? "Edit Order/Challan" : "New Order/Challan"} onClose={onClose}>
      <Field label="Date"><input type="date" value={form.date} onChange={e=>setF("date",e.target.value)}/></Field>
      <Field label="Order/Challan No."><input value={form.challanNo} onChange={e=>setF("challanNo",e.target.value)} placeholder="e.g. ORD-1001"/></Field>
      <Field label="Supplier">
        <select value={form.supplierId} onChange={e=>setF("supplierId",e.target.value)}>
          <option value="">Select supplier</option>
          {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      <Field label="Customer">
        <select value={form.customerId} onChange={e=>setF("customerId",e.target.value)}>
          <option value="">Select customer</option>
          {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", margin:"24px 0 12px" }}>
        <h4 style={{ fontSize:"16px" }}>Fabrics Ordered</h4>
      </div>
      {form.fabrics.map((f, i) => (
        <div key={f.id} style={{ background:"var(--surface2)", padding:"16px", borderRadius:"12px", marginBottom:"12px", border:"1px solid var(--border)" }}>
          <div style={{ display:"flex", justifyContent:"space-between", marginBottom:"12px" }}>
            <span style={{ fontSize:"12px", color:"var(--text2)", fontWeight:600 }}>ITEM #{i+1}</span>
            {form.fabrics.length > 1 && <span onClick={()=>removeFabric(f.id)} style={{ color:"var(--red)", fontSize:"12px", fontWeight:600 }}>Remove</span>}
          </div>
          <Field label="Fabric Name"><input value={f.name} onChange={e=>updateFabric(f.id, "name", e.target.value)} placeholder="e.g. Cotton Silk"/></Field>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"12px" }}>
            <Field label="Panna"><input value={f.panna} onChange={e=>updateFabric(f.id, "panna", e.target.value)} placeholder="e.g. 44"/></Field>
            <Field label="No. of Colours"><input type="number" inputMode="decimal" value={f.colors} onChange={e=>updateFabric(f.id, "colors", e.target.value)} placeholder="0"/></Field>
            <Field label="Mtrs per Colour"><input type="number" inputMode="decimal" value={f.mtrPerColor} onChange={e=>updateFabric(f.id, "mtrPerColor", e.target.value)} placeholder="0"/></Field>
            <Field label="Agreed Rate (₹)"><input type="number" inputMode="decimal" value={f.rate} onChange={e=>updateFabric(f.id, "rate", e.target.value)} placeholder="0"/></Field>
          </div>
          <div style={{ fontSize:"13px", color:"var(--text2)", marginTop:"8px" }}>
            Total Expected: <strong>{(parseFloat(f.colors)||0) * (parseFloat(f.mtrPerColor)||0)} mtr</strong>
          </div>
        </div>
      ))}
      <button className="btn-ghost" onClick={addFabric} style={{ marginBottom:"24px", color:"var(--blue)", borderColor:"var(--blueBg)" }}>+ Add Another Fabric</button>
      <button className="btn-primary" onClick={() => onSave(form)}>Save Order / Challan</button>
    </Modal>
  );
}

function BillFormModal({ bill, initialData, suppliers, customers, onSave, onClose }) {
  const isEdit = !!bill;
  const [form, setForm] = useState(bill || initialData || {
    id: uid(), date: today(), billNo: "", supplierId: "", customerId: "",
    notes: "", delivered: false, paid: false, paymentDate: "", paymentMode: "",
    discountPct: "", fabrics: [{ ...EMPTY_FABRIC, id: uid() }]
  });

  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));
  const addFabric = () => setForm(p => ({ ...p, fabrics: [...p.fabrics, { ...EMPTY_FABRIC, id: uid() }] }));
  const updateFabric = (id, k, v) => setForm(p => ({ ...p, fabrics: p.fabrics.map(f => f.id === id ? { ...f, [k]: v } : f) }));
  const removeFabric = (id) => setForm(p => ({ ...p, fabrics: p.fabrics.filter(f => f.id !== id) }));
  const totals = calcBillTotals(form.fabrics, form.discountPct);

  return (
    <Modal title={isEdit ? "Edit Bill" : "New Bill"} onClose={onClose}>
      {form.challanId && <div style={{ marginBottom:"16px", padding:"10px", background:"var(--blueBg)", color:"var(--blue)", borderRadius:"8px", fontSize:"13px" }}>Billing against Order/Challan. Adjust actual meters received below if necessary.</div>}
      <Field label="Date"><input type="date" value={form.date} onChange={e=>setF("date",e.target.value)}/></Field>
      <Field label="Bill number"><input value={form.billNo} onChange={e=>setF("billNo",e.target.value)} placeholder="e.g. S-101"/></Field>
      <Field label="Supplier">
        <select value={form.supplierId} onChange={e=>setF("supplierId",e.target.value)}>
          <option value="">Select supplier</option>
          {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      <Field label="Customer">
        <select value={form.customerId} onChange={e=>setF("customerId",e.target.value)}>
          <option value="">Select customer</option>
          {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", margin:"24px 0 12px" }}>
        <h4 style={{ fontSize:"16px" }}>Fabrics</h4>
      </div>
      {form.fabrics.map((f, i) => (
        <div key={f.id} style={{ background:"var(--surface2)", padding:"16px", borderRadius:"12px", marginBottom:"12px", border:"1px solid var(--border)" }}>
          <div style={{ display:"flex", justifyContent:"space-between", marginBottom:"12px" }}>
            <span style={{ fontSize:"12px", color:"var(--text2)", fontWeight:600 }}>ITEM #{i+1}</span>
            {form.fabrics.length > 1 && <span onClick={()=>removeFabric(f.id)} style={{ color:"var(--red)", fontSize:"12px", fontWeight:600 }}>Remove</span>}
          </div>
          <Field label="Fabric Name"><input value={f.name} onChange={e=>updateFabric(f.id, "name", e.target.value)}/></Field>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"12px" }}>
            <Field label="Actual Meters"><input type="number" inputMode="decimal" value={f.mtr} onChange={e=>updateFabric(f.id, "mtr", e.target.value)}/></Field>
            <Field label="Fold %" hint="e.g., L-97 → enter 97"><input type="number" inputMode="decimal" value={f.fold} onChange={e=>updateFabric(f.id, "fold", e.target.value)}/></Field>
            <Field label="Rate (₹)"><input type="number" inputMode="decimal" value={f.rate} onChange={e=>updateFabric(f.id, "rate", e.target.value)}/></Field>
            <Field label="Panna"><input value={f.panna} onChange={e=>updateFabric(f.id, "panna", e.target.value)}/></Field>
          </div>
        </div>
      ))}
      <button className="btn-ghost" onClick={addFabric} style={{ marginBottom:"24px", color:"var(--blue)", borderColor:"var(--blueBg)" }}>+ Add Another Fabric</button>
      <div style={{ background:"var(--surface2)", padding:"16px", borderRadius:"12px", marginBottom:"24px" }}>
        <h4 style={{ fontSize:"14px", marginBottom:"12px", color:"var(--text2)" }}>BILL TOTALS</h4>
        <div className="card-row"><span>Gross Amount</span><span>₹{fmt(totals.grossAmount)}</span></div>
        <Field label="Discount %">
          <input type="number" inputMode="decimal" value={form.discountPct} onChange={e=>setF("discountPct",e.target.value)} placeholder="0"/>
        </Field>
        <div className="card-row"><span>Ex-Tax</span><span>₹{fmt(totals.amountWithoutTax)}</span></div>
        <div className="card-row"><span>+ 5% GST</span><span>₹{fmt(totals.finalAmount - totals.amountWithoutTax)}</span></div>
        <div className="card-row" style={{ marginTop:"12px", paddingTop:"12px", borderTop:"1px solid var(--border)" }}>
          <span style={{ fontWeight:700, color:"var(--green)" }}>Final Amount</span>
          <span style={{ fontWeight:700, color:"var(--green)", fontSize:"18px" }}>₹{fmt(totals.finalAmount)}</span>
        </div>
        <div className="card-row" style={{ marginTop:"8px" }}>
          <span style={{ color:"var(--accent)", fontSize:"13px" }}>Your 1% Commission</span>
          <span style={{ color:"var(--accent)", fontWeight:700 }}>₹{fmt(totals.commission)}</span>
        </div>
      </div>
      <button className="btn-primary" onClick={() => onSave(form)}>Save Bill</button>
    </Modal>
  );
}

function PaymentModal({ bill, onClose, onSave }) {
  const [date, setDate] = useState(bill.paymentDate || today());
  const [mode, setMode] = useState(bill.paymentInfo?.mode || "online");
  const [chqNo, setChqNo] = useState(bill.paymentInfo?.chqNo || "");
  const [onlineRef, setOnlineRef] = useState(bill.paymentInfo?.onlineRef || "");
  const [onlineType, setOnlineType] = useState(bill.paymentInfo?.onlineType || "RTGS");
  const totals = calcBillTotals(bill.fabrics, bill.discountPct);

  return (
    <Modal title={bill.paid ? "Edit Payment" : "Record Payment"} onClose={onClose}>
      <p style={{ color:"var(--text2)", marginBottom:"16px", fontSize:"14px" }}>Receiving full payment of <strong>₹{fmt(totals.finalAmount)}</strong> for Bill <strong>{bill.billNo}</strong>.</p>
      <Field label="Date Paid"><input type="date" value={date} onChange={e=>setDate(e.target.value)}/></Field>
      <Field label="Mode">
        <select value={mode} onChange={e=>setMode(e.target.value)}>
          <option value="online">Online (RTGS/NEFT/UPI)</option>
          <option value="cheque">Cheque</option>
          <option value="cash">Cash</option>
        </select>
      </Field>
      {mode === "cheque" && (
        <Field label="Cheque Number"><input value={chqNo} onChange={e=>setChqNo(e.target.value)} placeholder="e.g. 000123"/></Field>
      )}
      {mode === "online" && (
        <>
          <Field label="Transfer Type">
            <select value={onlineType} onChange={e=>setOnlineType(e.target.value)}>
              <option value="RTGS">RTGS</option>
              <option value="NEFT">NEFT</option>
              <option value="UPI">UPI</option>
              <option value="IMPS">IMPS</option>
            </select>
          </Field>
          <Field label="Reference / UTR No."><input value={onlineRef} onChange={e=>setOnlineRef(e.target.value)} placeholder="Optional ref number"/></Field>
        </>
      )}
      <div style={{ background:"var(--accentBg)", padding:"12px", borderRadius:"8px", marginBottom:"24px", fontSize:"13px", color:"var(--accent)" }}>
        Commission of <strong>₹{fmt(totals.commission)}</strong> unlocked for <strong>{paymentQuarter(date).label}</strong>.
      </div>
      <button className="btn-primary" onClick={() => onSave(bill.id, date, {
        mode,
        chqNo: mode === 'cheque' ? chqNo : undefined,
        onlineRef: mode === 'online' ? onlineRef : undefined,
        onlineType: mode === 'online' ? onlineType : undefined,
      })}>{bill.paid ? "Update Payment" : "Confirm Payment"}</button>
    </Modal>
  );
}

function DebitNoteModal({ debitNote, suppliers, onSave, onClose }) {
  const isEdit = !!debitNote;
  const [form, setForm] = useState(debitNote || { id: uid(), date: today(), supplierId: "", amount: "", notes: "" });
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));
  return (
    <Modal title={isEdit ? "Edit Debit Note" : "New Debit Note"} onClose={onClose}>
      <Field label="Date"><input type="date" value={form.date} onChange={e=>setF("date",e.target.value)}/></Field>
      <Field label="Supplier">
        <select value={form.supplierId} onChange={e=>setF("supplierId",e.target.value)}>
          <option value="">Select supplier</option>
          {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      <Field label="Return Amount (₹)">
        <input type="number" inputMode="decimal" value={form.amount} onChange={e=>setF("amount",e.target.value)} placeholder="0.00"/>
      </Field>
      <Field label="Reason / Notes">
        <textarea value={form.notes} onChange={e=>setF("notes",e.target.value)} placeholder="e.g. Faulty fabric return" rows="3"/>
      </Field>
      <div style={{ background:"var(--redBg)", padding:"12px", borderRadius:"8px", marginBottom:"24px", fontSize:"13px", color:"var(--red)" }}>
        This will deduct <strong>₹{fmt((parseFloat(form.amount)||0)*0.01)}</strong> from your commission in <strong>{paymentQuarter(form.date).label}</strong>.
      </div>
      <button className="btn-primary" onClick={() => onSave(form)}>Save Debit Note</button>
    </Modal>
  );
}

// ─── PDF EXPORT ───────────────────────────────────────────────────────────────
const exportBillToPDF = (bill, supplier, customer) => {
  const totals = calcBillTotals(bill.fabrics, bill.discountPct);
  const printWindow = window.open('', '_blank');
  if (!printWindow) return;
  const html = `<html><head><title>Bill_${bill.billNo}</title><style>body{font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#333;padding:20px;max-width:800px;margin:0 auto;}.header{text-align:center;border-bottom:2px solid #333;padding-bottom:10px;margin-bottom:20px;}.details{display:flex;justify-content:space-between;margin-bottom:20px;background:#f9f9f9;padding:15px;border-radius:8px;}table{width:100%;border-collapse:collapse;margin-bottom:20px;}th,td{border:1px solid #ddd;padding:10px;text-align:left;font-size:14px;}th{background-color:#f2f2f2;}.totals{width:50%;margin-left:auto;}.totals-row{display:flex;justify-content:space-between;padding:5px 0;}.totals-row.bold{font-weight:bold;font-size:16px;border-top:2px solid #333;padding-top:10px;}</style></head><body><div class="header"><h2>INVOICE / BILL</h2><p>Bill No: <strong>${bill.billNo}</strong> | Date: <strong>${fmtDate(bill.date)}</strong></p></div><div class="details"><div><h4>Supplier</h4><p><strong>${supplier?.name||'N/A'}</strong><br/>${supplier?.city||''}<br/>${supplier?.phone||''}</p></div><div style="text-align:right;"><h4>Customer</h4><p><strong>${customer?.name||'N/A'}</strong><br/>${customer?.city||''}<br/>${customer?.phone||''}</p></div></div><table><thead><tr><th>Fabric</th><th>Meters</th><th>Fold</th><th>Final Mtr</th><th>Rate (₹)</th><th>Amount (₹)</th></tr></thead><tbody>${bill.fabrics.map(f=>{const c=calcFabric(f);return`<tr><td>${f.name||'Fabric'}${f.panna?` (${f.panna}")`:''})</td><td>${f.mtr||0}</td><td>${f.fold||100}%</td><td>${c.finalMtr.toFixed(2)}</td><td>₹${parseFloat(f.rate||0).toFixed(2)}</td><td>₹${c.amount.toFixed(2)}</td></tr>`;}).join('')}</tbody></table><div class="totals"><div class="totals-row"><span>Gross:</span><span>₹${fmt(totals.grossAmount)}</span></div><div class="totals-row"><span>Discount (${bill.discountPct||0}%):</span><span>-₹${fmt(totals.grossAmount*((parseFloat(bill.discountPct)||0)/100))}</span></div><div class="totals-row"><span>Ex-Tax:</span><span>₹${fmt(totals.amountWithoutTax)}</span></div><div class="totals-row"><span>GST 5%:</span><span>+₹${fmt(totals.finalAmount-totals.amountWithoutTax)}</span></div><div class="totals-row bold"><span>Final:</span><span>₹${fmt(totals.finalAmount)}</span></div></div><script>window.onload=function(){window.print();}</script></body></html>`;
  printWindow.document.write(html);
  printWindow.document.close();
};

const exportChallanToWhatsApp = (challan, supplier, customer) => {
  let text = `Supplier Name: ${supplier?.name||''}\nCustomer Name: ${customer?.name||''}\n`;
  challan.fabrics.forEach(f => {
    text += `\nFabric Name: ${f.name||''}\nPanna: ${f.panna||''}\nNo of Clrs: ${f.colors||''}\nMtrs per clr: ${f.mtrPerColor||''}\nRate: ${f.rate||''}\n`;
  });
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
};

// ─── PAGES ────────────────────────────────────────────────────────────────────
function Dashboard({ bills }) {
  const { unpaidBills, overdueBills, paidCommission } = useMemo(() => {
    const unpaid = bills.filter(b => !b.paid);
    const overdue = unpaid.filter(b => isOverdue(b.date, b.discountPct));
    const commission = bills.filter(b => b.paid).reduce((s,b) => s + calcBillTotals(b.fabrics, b.discountPct).commission, 0);
    return { unpaidBills: unpaid, overdueBills: overdue, paidCommission: commission };
  }, [bills]);

  return (
    <div>
      <h2 style={{ fontSize:"28px", marginBottom:"4px" }}>Dashboard</h2>
      <p style={{ color:"var(--text2)", marginBottom:"24px" }}>Daily command center.</p>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"12px", marginBottom:"24px" }}>
        <div className="mobile-card" style={{ padding:"16px", marginBottom:0 }}>
          <div className="card-label">Realized Comm</div>
          <div style={{ fontSize:"22px", fontWeight:"700", color:"var(--accent)", marginTop:"4px" }}>₹{fmt(paidCommission)}</div>
        </div>
        <div className="mobile-card" style={{ padding:"16px", marginBottom:0, background: overdueBills.length > 0 ? "var(--redBg)" : "var(--surface)", borderColor: overdueBills.length > 0 ? "rgba(224,85,85,0.3)" : "var(--border)" }}>
          <div className="card-label" style={{ color: overdueBills.length > 0 ? "var(--red)" : "var(--text3)" }}>Overdue Chase</div>
          <div style={{ fontSize:"22px", fontWeight:"700", color: overdueBills.length > 0 ? "var(--red)" : "var(--text)", marginTop:"4px" }}>{overdueBills.length} Bills</div>
        </div>
      </div>
      <h3 style={{ fontSize:"18px", marginBottom:"12px" }}>Action Required</h3>
      {unpaidBills.length === 0 ? (
        <div className="mobile-card" style={{ textAlign:"center", padding:"30px 20px" }}>
          <div style={{ fontSize:"30px", marginBottom:"10px" }}>🎉</div><p style={{ color:"var(--text2)" }}>All bills are cleared!</p>
        </div>
      ) : (
        unpaidBills.sort((a,b) => new Date(a.date)-new Date(b.date)).slice(0,5).map(b => {
          const isLate = isOverdue(b.date, b.discountPct);
          const dueD = calculateDueDate(b.date, b.discountPct);
          const amt = calcBillTotals(b.fabrics, b.discountPct).finalAmount;
          return (
            <div key={b.id} className="mobile-card" style={isLate ? { borderLeft:"4px solid var(--red)" } : {}}>
              <div className="card-row">
                <span className="card-value" style={{ fontWeight:700 }}>{b.billNo}</span>
                <span className="card-value" style={{ color:"var(--accent)", fontWeight:700 }}>₹{fmt(amt)}</span>
              </div>
              <div className="card-row" style={{ marginBottom:0 }}>
                <span style={{ fontSize:"13px", color:"var(--text2)" }}>Date: {fmtDate(b.date)} ({b.discountPct||0}%)</span>
                {isLate ? <span className="badge badge-red">Overdue</span> : <span style={{ fontSize:"12px", color:"var(--text3)" }}>Due: {fmtDate(dueD)}</span>}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

function SalesPage({ bills, challans, debitNotes, suppliers, customers, onSaveBill, onPayBill, onDeleteBill, onSaveChallan, onDeleteChallan, onSaveDebitNote, onDeleteDebitNote, onOpenExport }) {
  const [tab, setTab] = useState("bills");
  const [showBillForm, setShowBillForm] = useState(false);
  const [editBill, setEditBill] = useState(null);
  const [prefilledBillData, setPrefilledBillData] = useState(null);
  const [payBill, setPayBill] = useState(null);
  const [confirmDelBill, setConfirmDelBill] = useState(null);
  const [showChallanForm, setShowChallanForm] = useState(false);
  const [editChallan, setEditChallan] = useState(null);
  const [confirmDelChallan, setConfirmDelChallan] = useState(null);
  const [showDebitNoteForm, setShowDebitNoteForm] = useState(false);
  const [editDebitNote, setEditDebitNote] = useState(null);
  const [confirmDelDebitNote, setConfirmDelDebitNote] = useState(null);

  const convertToBill = (challan) => {
    setPrefilledBillData({
      id: uid(), date: today(), billNo: "",
      supplierId: challan.supplierId, customerId: challan.customerId,
      notes: `Against Order: ${challan.challanNo}`,
      delivered: false, paid: false, paymentDate: "", paymentMode: "",
      discountPct: "", challanId: challan.id,
      fabrics: challan.fabrics.map(f => ({ ...EMPTY_FABRIC, id: uid(), name: f.name, panna: f.panna, mtr: ((parseFloat(f.colors)||0)*(parseFloat(f.mtrPerColor)||0)), rate: f.rate }))
    });
    setEditBill(null);
    setShowBillForm(true);
  };

  return (
    <div>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:"16px" }}>
        <h2 style={{ fontSize:"28px" }}>Sales Hub</h2>
        <button onClick={onOpenExport} style={{ width:"auto", padding:"8px 14px", background:"var(--surface2)", color:"var(--green)", border:"1px solid var(--greenBg)", borderRadius:"10px", display:"flex", alignItems:"center", gap:"6px", fontSize:"13px" }}>
          <Icons.Download /> Export
        </button>
      </div>

      <div style={{ display:"flex", marginBottom:"20px", background:"var(--surface2)", borderRadius:"12px", padding:"6px", overflowX:"auto" }}>
        <button onClick={()=>setTab("bills")} style={{ flexShrink:0, padding:"10px 16px", borderRadius:"8px", background: tab==="bills"?"var(--surface)":"transparent", color: tab==="bills"?"var(--accent)":"var(--text2)" }}>Bills</button>
        <button onClick={()=>setTab("challans")} style={{ flexShrink:0, padding:"10px 16px", borderRadius:"8px", background: tab==="challans"?"var(--surface)":"transparent", color: tab==="challans"?"var(--blue)":"var(--text2)" }}>Orders</button>
        <button onClick={()=>setTab("debitnotes")} style={{ flexShrink:0, padding:"10px 16px", borderRadius:"8px", background: tab==="debitnotes"?"var(--surface)":"transparent", color: tab==="debitnotes"?"var(--red)":"var(--text2)" }}>Debit Notes</button>
      </div>

      {tab === "bills" && (
        <>
          <button className="btn-primary" style={{ marginBottom:"20px" }} onClick={() => { setEditBill(null); setPrefilledBillData(null); setShowBillForm(true); }}>+ Create New Bill</button>
          {bills.map(b => {
            const sup = suppliers.find(s=>s.id===b.supplierId)?.name || "—";
            const cus = customers.find(c=>c.id===b.customerId)?.name || "—";
            const totals = calcBillTotals(b.fabrics, b.discountPct);
            const late = !b.paid && isOverdue(b.date, b.discountPct);
            return (
              <div key={b.id} className="mobile-card">
                <div className="card-row">
                  <span style={{ fontSize:"16px", fontWeight:700 }}>{b.billNo}</span>
                  <span className={`badge ${b.paid ? "badge-green" : "badge-amber"}`}>{b.paid ? "Paid" : "Pending"}</span>
                </div>
                <div style={{ margin:"12px 0", padding:"12px", background:"var(--surface2)", borderRadius:"8px" }}>
                  <div className="card-row"><span className="card-label">Supplier</span><span className="card-value" style={{ color:"var(--teal)", fontSize:"13px" }}>{sup}</span></div>
                  <div className="card-row" style={{ marginBottom:0 }}><span className="card-label">Customer</span><span className="card-value" style={{ color:"var(--blue)", fontSize:"13px" }}>{cus}</span></div>
                </div>
                <div className="card-row"><span className="card-label">Final Amount</span><span className="card-value">₹{fmt(totals.finalAmount)}</span></div>
                <div className="card-row"><span className="card-label">Commission</span><span className="card-value" style={{ color:"var(--accent)" }}>₹{fmt(totals.commission)}</span></div>
                {!b.paid && (
                  <div className="card-row">
                    <span className="card-label">Due Status</span>
                    <span className="card-value" style={{ color: late ? "var(--red)" : "var(--text2)", fontSize:"13px" }}>{fmtDate(calculateDueDate(b.date, b.discountPct))} {late && "(Overdue)"}</span>
                  </div>
                )}
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"8px", marginTop:"16px" }}>
                  <button className="btn-ghost btn-sm" onClick={() => { setEditBill(b); setShowBillForm(true); }}>Edit</button>
                  <button className="btn-ghost btn-sm" style={{ color:"var(--blue)" }} onClick={() => exportBillToPDF(b, suppliers.find(s=>s.id===b.supplierId), customers.find(c=>c.id===b.customerId))}>PDF</button>
                  {confirmDelBill === b.id ? (
                    <button className="btn-danger btn-sm" style={{ gridColumn: b.paid ? "span 2" : "auto" }} onClick={() => onDeleteBill(b.id)}>Confirm</button>
                  ) : (
                    <button className="btn-ghost btn-sm" style={{ color:"var(--red)", gridColumn: b.paid ? "span 2" : "auto" }} onClick={() => setConfirmDelBill(b.id)}>Delete</button>
                  )}
                  {!b.paid && (
                    <button className="btn-primary btn-sm" style={{ background: late ? "var(--red)" : "var(--accent)", color: late?"white":"black" }} onClick={()=>setPayBill(b)}>Pay</button>
                  )}
                </div>
              </div>
            );
          })}
          {bills.length === 0 && <p style={{ color:"var(--text3)", textAlign:"center", marginTop:"40px" }}>No bills recorded yet.</p>}
        </>
      )}

      {tab === "challans" && (
        <>
          <button className="btn-primary" style={{ marginBottom:"20px", background:"var(--blueBg)", color:"var(--blue)", border:"1px dashed var(--blue)" }} onClick={() => { setEditChallan(null); setShowChallanForm(true); }}>+ Log New Order (Challan)</button>
          {challans.map(ch => {
            const sup = suppliers.find(s=>s.id===ch.supplierId)?.name || "—";
            const cus = customers.find(c=>c.id===ch.customerId)?.name || "—";
            const totalMtr = ch.fabrics.reduce((sum,f) => sum + ((parseFloat(f.colors)||0)*(parseFloat(f.mtrPerColor)||0)), 0);
            return (
              <div key={ch.id} className="mobile-card" style={{ borderLeft: ch.status==='billed' ? "4px solid var(--green)" : "4px solid var(--accent)" }}>
                <div className="card-row">
                  <span style={{ fontSize:"16px", fontWeight:700 }}>{ch.challanNo || 'No Order #'}</span>
                  <span className={`badge ${ch.status==='billed' ? "badge-green" : "badge-amber"}`}>{ch.status==='billed' ? "Billed" : "Pending"}</span>
                </div>
                <div className="card-row" style={{ marginBottom:0 }}>
                  <span style={{ fontSize:"13px", color:"var(--text2)" }}>Ordered: {fmtDate(ch.date)}</span>
                  <span style={{ fontSize:"13px", fontWeight:600 }}>{totalMtr} mtr expected</span>
                </div>
                <div style={{ margin:"12px 0", padding:"12px", background:"var(--surface2)", borderRadius:"8px" }}>
                  <div className="card-row" style={{ marginBottom:"4px" }}><span className="card-label">Supplier</span><span className="card-value" style={{ color:"var(--teal)", fontSize:"13px" }}>{sup}</span></div>
                  <div className="card-row" style={{ marginBottom:0 }}><span className="card-label">Customer</span><span className="card-value" style={{ color:"var(--blue)", fontSize:"13px" }}>{cus}</span></div>
                </div>
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"8px", marginTop:"16px" }}>
                  <button className="btn-ghost btn-sm" onClick={() => { setEditChallan(ch); setShowChallanForm(true); }}>Edit Order</button>
                  <button className="btn-ghost btn-sm" style={{ color:"#25D366" }} onClick={() => exportChallanToWhatsApp(ch, suppliers.find(s=>s.id===ch.supplierId), customers.find(cu=>cu.id===ch.customerId))}>WhatsApp</button>
                  {confirmDelChallan === ch.id ? (
                    <button className="btn-danger btn-sm" onClick={() => onDeleteChallan(ch.id)}>Confirm Delete</button>
                  ) : (
                    <button className="btn-ghost btn-sm" style={{ color:"var(--red)" }} onClick={() => setConfirmDelChallan(ch.id)}>Delete</button>
                  )}
                  {ch.status !== 'billed' && <button className="btn-primary btn-sm" onClick={() => convertToBill(ch)}>Convert to Bill</button>}
                </div>
              </div>
            );
          })}
          {challans.length === 0 && <p style={{ color:"var(--text3)", textAlign:"center", marginTop:"40px" }}>No active orders.</p>}
        </>
      )}

      {tab === "debitnotes" && (
        <>
          <button className="btn-primary" style={{ marginBottom:"20px", background:"var(--redBg)", color:"var(--red)", border:"1px dashed var(--red)" }} onClick={() => { setEditDebitNote(null); setShowDebitNoteForm(true); }}>+ Add Debit Note (Returns)</button>
          {debitNotes.map(dn => {
            const sup = suppliers.find(s=>s.id===dn.supplierId)?.name || "—";
            return (
              <div key={dn.id} className="mobile-card" style={{ borderLeft:"4px solid var(--red)" }}>
                <div className="card-row">
                  <span style={{ fontSize:"16px", fontWeight:700 }}>{fmtDate(dn.date)}</span>
                  <span style={{ fontSize:"16px", fontWeight:700, color:"var(--red)" }}>₹{fmt(parseFloat(dn.amount)||0)}</span>
                </div>
                <div className="card-row" style={{ marginBottom:0 }}>
                  <span style={{ fontSize:"13px", color:"var(--teal)" }}>{sup}</span>
                  <span style={{ fontSize:"12px", color:"var(--text3)" }}>Comm Deduct: ₹{fmt((parseFloat(dn.amount)||0)*0.01)}</span>
                </div>
                {dn.notes && <div style={{ marginTop:"12px", fontSize:"13px", color:"var(--text2)" }}>"{dn.notes}"</div>}
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:"8px", marginTop:"16px" }}>
                  <button className="btn-ghost btn-sm" onClick={() => { setEditDebitNote(dn); setShowDebitNoteForm(true); }}>Edit Note</button>
                  {confirmDelDebitNote === dn.id ? (
                    <button className="btn-danger btn-sm" onClick={() => onDeleteDebitNote(dn.id)}>Confirm Delete</button>
                  ) : (
                    <button className="btn-ghost btn-sm" style={{ color:"var(--red)" }} onClick={() => setConfirmDelDebitNote(dn.id)}>Delete</button>
                  )}
                </div>
              </div>
            );
          })}
          {debitNotes.length === 0 && <p style={{ color:"var(--text3)", textAlign:"center", marginTop:"40px" }}>No debit notes recorded.</p>}
        </>
      )}

      {showBillForm && <BillFormModal bill={editBill} initialData={prefilledBillData} suppliers={suppliers} customers={customers} onSave={(b)=>{onSaveBill(b); setShowBillForm(false); setEditBill(null); setPrefilledBillData(null);}} onClose={()=>{setShowBillForm(false); setEditBill(null); setPrefilledBillData(null);}} />}
      {showChallanForm && <ChallanFormModal challan={editChallan} suppliers={suppliers} customers={customers} onSave={(c)=>{onSaveChallan(c); setShowChallanForm(false); setEditChallan(null);}} onClose={()=>{setShowChallanForm(false); setEditChallan(null);}} />}
      {showDebitNoteForm && <DebitNoteModal debitNote={editDebitNote} suppliers={suppliers} onSave={(dn)=>{onSaveDebitNote(dn); setShowDebitNoteForm(false); setEditDebitNote(null);}} onClose={()=>{setShowDebitNoteForm(false); setEditDebitNote(null);}} />}
      {payBill && <PaymentModal bill={payBill} onSave={(id,d,pi)=>{onPayBill(id,d,pi); setPayBill(null);}} onClose={()=>setPayBill(null)} />}
    </div>
  );
}

function LedgerPage({ bills, suppliers, customers, onPayBill, onUnpayBill }) {
  const unpaidBills = useMemo(() => bills.filter(b=>!b.paid).sort((a,b)=>new Date(a.date)-new Date(b.date)), [bills]);
  const paidBills = useMemo(() => bills.filter(b=>b.paid).sort((a,b)=>new Date(b.paymentDate)-new Date(a.paymentDate)), [bills]);
  const [editPayBill, setEditPayBill] = useState(null);
  const [confirmUnpay, setConfirmUnpay] = useState(null);

  return (
    <div>
      <h2 style={{ fontSize:"28px", marginBottom:"20px" }}>Ledger</h2>
      {unpaidBills.length > 0 && (
        <div style={{ marginBottom:"24px" }}>
          <h3 style={{ fontSize:"16px", marginBottom:"12px", color:"var(--accent)" }}>Pending Payments</h3>
          {unpaidBills.map(b => {
            const cus = customers.find(c=>c.id===b.customerId)?.name || "—";
            const t = calcBillTotals(b.fabrics, b.discountPct);
            return (
              <div key={b.id} className="mobile-card" style={{ padding:"12px 16px", display:"flex", justifyContent:"space-between", alignItems:"center", borderLeft:"4px solid var(--accent)" }}>
                <div>
                  <div style={{ fontSize:"15px", fontWeight:700 }}>{b.billNo} <span style={{ fontSize:"13px", fontWeight:400, color:"var(--text2)", marginLeft:"4px" }}>{cus}</span></div>
                  <div style={{ fontSize:"14px", color:"var(--text)" }}>₹{fmt(t.finalAmount)}</div>
                </div>
                <button className="btn-primary btn-sm" style={{ width:"auto" }} onClick={() => setEditPayBill(b)}>Pay</button>
              </div>
            );
          })}
        </div>
      )}
      <h3 style={{ fontSize:"16px", marginBottom:"12px", color:"var(--text2)" }}>Payment History</h3>
      {paidBills.map(b => {
        const cus = customers.find(c=>c.id===b.customerId)?.name || "—";
        const t = calcBillTotals(b.fabrics, b.discountPct);
        return (
          <div key={b.id} className="mobile-card">
            <div className="card-row">
              <span style={{ fontSize:"16px", fontWeight:700 }}>{b.billNo}</span>
              <span style={{ fontSize:"16px", fontWeight:700, color:"var(--green)" }}>₹{fmt(t.finalAmount)}</span>
            </div>
            <div className="card-row" style={{ marginBottom:0 }}>
              <span style={{ fontSize:"13px", color:"var(--text2)" }}>Paid: {fmtDate(b.paymentDate)}</span>
              <span style={{ fontSize:"13px", color:"var(--blue)" }}>{cus}</span>
            </div>
            <div style={{ marginTop:"12px", paddingTop:"12px", borderTop:"1px solid var(--border)", display:"flex", justifyContent:"space-between" }}>
              <span className="card-label">Commission Earned</span>
              <span className="card-value" style={{ color:"var(--accent)" }}>₹{fmt(t.commission)}</span>
            </div>
            <div style={{ display:"flex", gap:"8px", marginTop:"16px" }}>
              <button className="btn-ghost btn-sm" style={{ flex:1 }} onClick={() => setEditPayBill(b)}>Edit Payment</button>
              {confirmUnpay === b.id ? (
                <button className="btn-danger btn-sm" style={{ flex:1 }} onClick={() => onUnpayBill(b.id)}>Confirm Unpay</button>
              ) : (
                <button className="btn-ghost btn-sm" style={{ flex:1, color:"var(--red)" }} onClick={() => setConfirmUnpay(b.id)}>Mark Unpaid</button>
              )}
            </div>
          </div>
        );
      })}
      {paidBills.length === 0 && <p style={{ color:"var(--text3)", textAlign:"center", marginTop:"20px" }}>No payments recorded yet.</p>}
      {editPayBill && <PaymentModal bill={editPayBill} onSave={(id,d,pi)=>{onPayBill(id,d,pi); setEditPayBill(null);}} onClose={()=>setEditPayBill(null)} />}
    </div>
  );
}

function CommissionPage({ bills, debitNotes }) {
  const byQuarter = useMemo(() => {
    const bq = {};
    bills.filter(b=>b.paid&&b.paymentDate).forEach(b => {
      const q = paymentQuarter(b.paymentDate);
      const key = `${q.year}-${q.month}`;
      if (!bq[key]) bq[key] = { quarter: q.label, bills: [], deductions: 0 };
      bq[key].bills.push(b);
    });
    (debitNotes || []).forEach(dn => {
      const q = paymentQuarter(dn.date);
      const key = `${q.year}-${q.month}`;
      if (!bq[key]) bq[key] = { quarter: q.label, bills: [], deductions: 0 };
      bq[key].deductions += (parseFloat(dn.amount) || 0) * 0.01;
    });
    return bq;
  }, [bills, debitNotes]);

  const rows = Object.values(byQuarter).sort((a,b)=>b.quarter.localeCompare(a.quarter));

  return (
    <div>
      <h2 style={{ fontSize:"28px", marginBottom:"20px" }}>Payouts</h2>
      {rows.map(row => {
        const totalComm = row.bills.reduce((s,b)=>s+calcBillTotals(b.fabrics,b.discountPct).commission,0);
        const netComm = Math.max(0, totalComm - row.deductions);
        return (
          <div key={row.quarter} className="mobile-card" style={{ border:"1px solid var(--accentBg)" }}>
            <div className="card-row" style={{ alignItems:"center", marginBottom:"16px" }}>
              <span style={{ fontSize:"20px", fontWeight:700, fontFamily:"Syne", color:"var(--accent)" }}>{row.quarter}</span>
              <div style={{ textAlign:"right" }}>
                <div style={{ fontSize:"24px", fontWeight:700, color: netComm > 0 ? "var(--text)" : "var(--text2)" }}>₹{fmt(netComm)}</div>
                {row.deductions > 0 && <div style={{ fontSize:"12px", color:"var(--red)" }}>-₹{fmt(row.deductions)} (Debit Notes)</div>}
              </div>
            </div>
            {row.bills.length > 0 && <div className="card-label" style={{ marginBottom:"8px" }}>Included Bills</div>}
            {row.bills.map(b => (
              <div key={b.id} style={{ display:"flex", justifyContent:"space-between", padding:"10px 0", borderTop:"1px solid var(--border)", fontSize:"14px" }}>
                <span>{b.billNo} <span style={{ color:"var(--text3)", fontSize:"12px" }}>({fmtDate(b.paymentDate)})</span></span>
                <span style={{ color:"var(--accent)", fontWeight:600 }}>₹{fmt(calcBillTotals(b.fabrics, b.discountPct).commission)}</span>
              </div>
            ))}
          </div>
        );
      })}
      {rows.length === 0 && <p style={{ color:"var(--text3)", textAlign:"center", marginTop:"40px" }}>No commissions realized yet.</p>}
    </div>
  );
}

function PartiesPage({ suppliers, customers, bills, onSaveEntity, onDeleteEntity }) {
  const [tab, setTab] = useState("suppliers");
  const [showForm, setShowForm] = useState(false);
  const [editEntity, setEditEntity] = useState(null);
  const [confirmDel, setConfirmDel] = useState(null);
  const entities = tab === "suppliers" ? suppliers : customers;

  return (
    <div>
      <h2 style={{ fontSize:"28px", marginBottom:"16px" }}>Parties</h2>
      <div style={{ display:"flex", marginBottom:"20px", background:"var(--surface2)", borderRadius:"12px", padding:"6px" }}>
        <button onClick={()=>setTab("suppliers")} style={{ flex:1, padding:"10px", borderRadius:"8px", background: tab==="suppliers"?"var(--surface)":"transparent", color: tab==="suppliers"?"var(--accent)":"var(--text2)" }}>Suppliers (Surat)</button>
        <button onClick={()=>setTab("customers")} style={{ flex:1, padding:"10px", borderRadius:"8px", background: tab==="customers"?"var(--surface)":"transparent", color: tab==="customers"?"var(--blue)":"var(--text2)" }}>Customers (Ahmed)</button>
      </div>
      <button className="btn-ghost" style={{ marginBottom:"20px", color: tab==="suppliers"?"var(--accent)":"var(--blue)", border:`1px dashed ${tab==="suppliers"?"var(--accent)":"var(--blue)"}` }} onClick={()=>{ setEditEntity(null); setShowForm(true); }}>
        + Add New {tab==="suppliers"?"Supplier":"Customer"}
      </button>
      {entities.map(e => {
        const count = bills.filter(b => tab==="suppliers"?b.supplierId===e.id:b.customerId===e.id).length;
        return (
          <div key={e.id} className="mobile-card">
            <div style={{ fontSize:"18px", fontWeight:700, marginBottom:"4px" }}>{e.name}</div>
            <div style={{ fontSize:"13px", color:"var(--text2)", marginBottom:"12px" }}>{e.city} {e.phone && `• 📞 ${e.phone}`}</div>
            <div className="card-label" style={{ color:"var(--text3)" }}>{count} Bills Logged</div>
            <div style={{ display:"flex", gap:"8px", marginTop:"16px" }}>
              <button className="btn-ghost btn-sm" style={{ flex:1 }} onClick={() => { setEditEntity(e); setShowForm(true); }}>Edit</button>
              {confirmDel === e.id ? (
                <button className="btn-danger btn-sm" style={{ flex:1 }} onClick={() => onDeleteEntity(tab, e.id)}>Confirm Delete</button>
              ) : (
                <button className="btn-ghost btn-sm" style={{ flex:1, color: count > 0 ? "var(--text3)" : "var(--red)" }} onClick={() => { if (count > 0) return; setConfirmDel(e.id); }}>
                  {count > 0 ? "In Use" : "Delete"}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {showForm && (
        <Modal title={`${editEntity ? "Edit" : "New"} ${tab==="suppliers"?"Supplier":"Customer"}`} onClose={()=>{setShowForm(false); setEditEntity(null);}}>
          <form onSubmit={e => {
            e.preventDefault();
            const fd = new FormData(e.target);
            onSaveEntity(tab, { id: editEntity?.id || uid(), name: fd.get("name"), city: tab==="suppliers"?"Surat":"Ahmedabad", phone: fd.get("phone") });
            setShowForm(false); setEditEntity(null);
          }}>
            <Field label="Name"><input name="name" required defaultValue={editEntity?.name} placeholder="Business Name"/></Field>
            <Field label="Phone"><input name="phone" defaultValue={editEntity?.phone} placeholder="Optional"/></Field>
            <button className="btn-primary" type="submit" style={{ marginTop:"16px" }}>Save Entity</button>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ─── ROOT APP ─────────────────────────────────────────────────────────────────
export default function App() {
  const [page, setPage] = useState("dashboard");
  const [bills, setBills] = useState([]);
  const [challans, setChallans] = useState([]);
  const [debitNotes, setDebitNotes] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [showExport, setShowExport] = useState(false);

  useEffect(() => {
    (async () => {
      const b  = await load("fl:bills",      []);
      const ch = await load("fl:challans",   []);
      const dn = await load("fl:debitnotes", []);
      const s  = await load("fl:suppliers",  [{ id:"s1", name:"Shreeji Mills",    city:"Surat"     }]);
      const c  = await load("fl:customers",  [{ id:"c1", name:"Amdavad Garments", city:"Ahmedabad" }]);
      setBills(b); setChallans(ch); setDebitNotes(dn); setSuppliers(s); setCustomers(c);
      setLoaded(true);
    })();
  }, []);

  useEffect(() => { if (loaded) { const t = setTimeout(() => save("fl:bills",      bills),      500); return () => clearTimeout(t); } }, [bills,      loaded]);
  useEffect(() => { if (loaded) { const t = setTimeout(() => save("fl:challans",   challans),   500); return () => clearTimeout(t); } }, [challans,   loaded]);
  useEffect(() => { if (loaded) { const t = setTimeout(() => save("fl:debitnotes", debitNotes), 500); return () => clearTimeout(t); } }, [debitNotes, loaded]);
  useEffect(() => { if (loaded) { const t = setTimeout(() => save("fl:suppliers",  suppliers),  500); return () => clearTimeout(t); } }, [suppliers,  loaded]);
  useEffect(() => { if (loaded) { const t = setTimeout(() => save("fl:customers",  customers),  500); return () => clearTimeout(t); } }, [customers,  loaded]);

  const handleSaveChallan    = (c)  => setChallans(p  => p.find(x=>x.id===c.id)  ? p.map(x=>x.id===c.id ?c :x) : [c,...p]);
  const handleDeleteChallan  = (id) => setChallans(p  => p.filter(c=>c.id!==id));
  const handleSaveDebitNote  = (dn) => setDebitNotes(p=> p.find(x=>x.id===dn.id)? p.map(x=>x.id===dn.id?dn:x): [dn,...p]);
  const handleDeleteDebitNote= (id) => setDebitNotes(p=> p.filter(d=>d.id!==id));

  const handleSaveBill = (b) => {
    setBills(p => p.find(x=>x.id===b.id) ? p.map(x=>x.id===b.id?b:x) : [b,...p]);
    if (b.challanId) setChallans(p => p.map(c => c.id===b.challanId ? {...c, status:'billed'} : c));
  };
  const handleDeleteBill = (id) => setBills(p => p.filter(b=>b.id!==id));
  const handlePayBill    = (id, date, pi) => setBills(p => p.map(b => b.id===id ? {...b, paid:true, paymentDate:date, paymentInfo:pi} : b));
  const handleUnpayBill  = (id) => setBills(p => p.map(b => b.id===id ? {...b, paid:false, paymentDate:"", paymentInfo:null} : b));

  const handleSaveEntity  = (type, entity) => {
    if (type==="suppliers") setSuppliers(p => p.find(e=>e.id===entity.id) ? p.map(e=>e.id===entity.id?entity:e) : [entity,...p]);
    else                    setCustomers(p => p.find(e=>e.id===entity.id) ? p.map(e=>e.id===entity.id?entity:e) : [entity,...p]);
  };
  const handleDeleteEntity = (type, id) => {
    if (type==="suppliers") setSuppliers(p => p.filter(e=>e.id!==id));
    else                    setCustomers(p => p.filter(e=>e.id!==id));
  };

  const alerts = useMemo(() => bills.filter(b => !b.paid && isOverdue(b.date, b.discountPct)).length, [bills]);

  if (!loaded) return <div style={{ background:"#0d0f12", height:"100vh" }} />;

  return (
    <div style={{ background:"var(--bg)", color:"var(--text)", minHeight:"100vh", paddingBottom:"90px" }}>
      <style>{CSS}</style>

      <div style={{ background:"var(--surface)", padding:"16px 20px", borderBottom:"1px solid var(--border)", position:"sticky", top:0, zIndex:100, display:"flex", alignItems:"center", justifyContent:"space-between" }}>
        <div style={{ display:"flex", alignItems:"center" }}>
          <div style={{ width:"32px", height:"32px", background:"var(--accentBg)", color:"var(--accent)", borderRadius:"8px", display:"flex", alignItems:"center", justifyContent:"center", marginRight:"12px" }}>
            <Icons.Bill />
          </div>
          <h1 style={{ fontSize:"18px", fontWeight:700, margin:0, letterSpacing:"0.5px" }}>FabricLedger</h1>
        </div>
        {/* Global export button in header */}
        <button onClick={() => setShowExport(true)} style={{ width:"auto", padding:"7px 13px", background:"var(--greenBg)", color:"var(--green)", border:"1px solid rgba(46,204,138,0.25)", borderRadius:"8px", display:"flex", alignItems:"center", gap:"5px", fontSize:"12px", fontFamily:"Syne", fontWeight:600 }}>
          <Icons.Download /> CSV
        </button>
      </div>

      <div style={{ padding:"20px" }}>
        {page === "dashboard"  && <Dashboard bills={bills} />}
        {page === "bills"      && <SalesPage bills={bills} challans={challans} debitNotes={debitNotes} suppliers={suppliers} customers={customers} onSaveBill={handleSaveBill} onPayBill={handlePayBill} onDeleteBill={handleDeleteBill} onSaveChallan={handleSaveChallan} onDeleteChallan={handleDeleteChallan} onSaveDebitNote={handleSaveDebitNote} onDeleteDebitNote={handleDeleteDebitNote} onOpenExport={() => setShowExport(true)} />}
        {page === "payments"   && <LedgerPage bills={bills} suppliers={suppliers} customers={customers} onPayBill={handlePayBill} onUnpayBill={handleUnpayBill} />}
        {page === "commission" && <CommissionPage bills={bills} debitNotes={debitNotes} />}
        {page === "parties"    && <PartiesPage suppliers={suppliers} customers={customers} bills={bills} onSaveEntity={handleSaveEntity} onDeleteEntity={handleDeleteEntity} />}
      </div>

      <BottomNav page={page} setPage={setPage} alerts={alerts} />

      {showExport && (
        <CSVExportModal
          onClose={() => setShowExport(false)}
          bills={bills} challans={challans} debitNotes={debitNotes}
          suppliers={suppliers} customers={customers}
        />
      )}
    </div>
  );
}