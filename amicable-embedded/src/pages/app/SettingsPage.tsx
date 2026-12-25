// Settings: the profile Amicable answers from, industries, hours, contacts and preferences.
// (Team accounts are off: only the signed-in owner gets into a business here.)
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { useBiz, useSession } from "../../session";
import { Card, ErrorNote, Field, Icon, Note, PageHeader, useAction } from "../../components/ui";
import { BUSINESS_CATEGORIES, BUSINESS_SIZES, TIMEZONES, WEEKDAYS, type Hours } from "../../../shared/platform";
import type { BusinessProfile } from "../../../shared/platformTypes";
import { VoiceSettings } from "../../components/AmicableVoice";
import { AmicablePrefsForm } from "../../components/AmicablePrefs";
import { LearnedList } from "../../components/LearnedList";
import { NotificationSettings } from "../../components/NotificationSettings";
import { ContactsCard, OutboundCard } from "../../components/ContactsCard";

const DAY: Record<string, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

function ProfileForm() {
  const { b, business, can, reload } = useBiz();
  const { refresh } = useSession();
  const [f, setF] = useState({ ...business });
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const editable = can("manager");
  const set = (k: keyof BusinessProfile) => (e: { target: { value: string } }) => { setSaved(false); setF({ ...f, [k]: e.target.value }); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = (v: string | null) => (v && v.trim() ? v.trim() : null);
    const body = {
      name: f.name, categories: f.categories, size: n(f.size), description: n(f.description), services: n(f.services), address: n(f.address), city: n(f.city),
      timezone: f.timezone, phone: n(f.phone), email: n(f.email), website: n(f.website), hours: f.hours,
    };
    if (await run(() => api(b("/profile"), { method: "PUT", body }))) { setSaved(true); await reload(); await refresh(); }
  };
  const setHours = (d: string, v: { open: string; close: string } | null) => { setSaved(false); setF({ ...f, hours: { ...f.hours, [d]: v } as Hours }); };
  const toggleCat = (id: string) => { setSaved(false); setF({ ...f, categories: f.categories.includes(id) ? f.categories.filter((c) => c !== id) : [...f.categories, id] }); };
  return (
    <form className="stack" onSubmit={submit}>
      <fieldset disabled={!editable} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <Card title="Business profile">
          <div className="stack">
            <p className="small muted">Amicable, the AI receptionist and customer chat answer from these details. They follow your listing and website until you change them here; what the public sees is edited on your Website page.</p>
            <div className="form-grid">
              <Field label="Business name" required><input className="in" required value={f.name} onChange={set("name")} /></Field>
              <Field label="Size"><select className="in" value={f.size ?? ""} onChange={set("size")}><option value="">—</option>{BUSINESS_SIZES.map((s) => <option key={s}>{s}</option>)}</select></Field>
              <Field label="Phone"><input className="in" value={f.phone ?? ""} onChange={set("phone")} /></Field>
              <Field label="Email"><input className="in" type="email" value={f.email ?? ""} onChange={set("email")} /></Field>
              <Field label="Website"><input className="in" value={f.website ?? ""} onChange={set("website")} /></Field>
              <Field label="Street address"><input className="in" value={f.address ?? ""} onChange={set("address")} /></Field>
              <Field label="City / area"><input className="in" value={f.city ?? ""} onChange={set("city")} /></Field>
              <Field label="Time zone"><select className="in" value={f.timezone} onChange={set("timezone")}>{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</select></Field>
            </div>
            <Field label="About the business" help="A sentence or two customers would want to know."><textarea className="in" rows={2} value={f.description ?? ""} onChange={set("description")} /></Field>
            <Field label="Services and prices" help="What you offer. The AI quotes only what's written here."><textarea className="in" rows={4} value={f.services ?? ""} onChange={set("services")} /></Field>
          </div>
        </Card>
        <Card title="Industries">
          <div className="stack-sm">
            <div className="chips">{BUSINESS_CATEGORIES.map((c) => <button type="button" key={c.id} className="chip" aria-pressed={f.categories.includes(c.id)} onClick={() => toggleCat(c.id)}>{c.label}</button>)}</div>
            <p className="tiny faint">Changes which tools are recommended in the tool library. Tools you already use stay on.</p>
          </div>
        </Card>
        <Card title="Opening hours">
          <div className="stack-sm">
            {WEEKDAYS.map((d) => {
              const h = f.hours[d];
              return (
                <div key={d} className="row hours-row">
                  <span className="small hours-day">{DAY[d]}</span>
                  <label className="check small hours-open"><input type="checkbox" checked={!!h} onChange={(e) => setHours(d, e.target.checked ? { open: "09:00", close: "17:00" } : null)} /> Open</label>
                  {h ? (
                    <>
                      <input className="in" type="time" value={h.open} onChange={(e) => setHours(d, { ...h, open: e.target.value })} aria-label={`${DAY[d]} opening time`} />
                      <span className="small muted">to</span>
                      <input className="in" type="time" value={h.close} onChange={(e) => setHours(d, { ...h, close: e.target.value })} aria-label={`${DAY[d]} closing time`} />
                    </>
                  ) : <span className="small faint">Closed</span>}
                </div>
              );
            })}
          </div>
        </Card>
      </fieldset>
      <ErrorNote error={error} />
      {editable ? <div className="row"><button className="b b-primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>{saved && <span className="small" style={{ color: "var(--c-green)" }}>Saved</span>}</div> : <p className="small muted">Only owners and managers can edit the profile.</p>}
    </form>
  );
}

export default function SettingsPage() {
  const { business } = useBiz();
  return (
    <>
      <PageHeader title="Settings" icon="Settings" subtitle={business.name} actions={<Link className="b" to="/app/tools"><Icon name="Grid3x3" size={16} /> Manage tools</Link>} />
      {business.isDemo && <Note tone="info">This is a demo business with fictional data.</Note>}
      <div className="dash-grid">
        <ProfileForm />
        <div className="stack">
          <ContactsCard />
          <OutboundCard />
          <Card title="Amicable">
            <AmicablePrefsForm />
          </Card>
          <Card title="What Amicable has learned">
            <LearnedList />
          </Card>
          <Card title="Notifications">
            <NotificationSettings />
          </Card>
          <Card title="Amicable's voice">
            <VoiceSettings />
          </Card>
        </div>
      </div>
    </>
  );
}
