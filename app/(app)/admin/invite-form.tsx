"use client";
import { useActionState, useState } from "react";
import { AppForm } from "@/components/app-form";
import { formMsgs, type Dict } from "@/lib/i18n";
import { inviteMember } from "./actions";

type Role = "employee" | "manager" | "admin";

export function InviteForm({ d }: { d: Dict }) {
  const [state, action, pending] = useActionState(inviteMember, null);
  const [role, setRole] = useState<Role>("employee");
  const err = state && !state.ok ? state.error : undefined;
  const fieldErr = err && err in d.inviteErrors ? d.inviteErrors[err as keyof Dict["inviteErrors"]] : undefined;
  return (
    <AppForm action={action} className="form-grid" msgs={formMsgs(d)} testId="invite-form">
      <label className="field">{d.loginEmail}
        <input className="input" name="email" type="email" dir="ltr" required maxLength={200}
          aria-invalid={err === "email" || err === "member" || err === "open" ? true : undefined} />
      </label>
      <label className="field">{d.name}<input className="input" name="displayName" required maxLength={120} dir="auto"
        aria-invalid={err === "name" ? true : undefined} /></label>
      <label className="field">{d.role}
        <select className="input" name="role" value={role} onChange={(e) => setRole(e.target.value as Role)} aria-describedby="role-help">
          <option value="employee">{d.roleEmployee}</option>
          <option value="manager">{d.roleManager}</option>
          <option value="admin">{d.roleAdmin}</option>
        </select>
        <span id="role-help" className="hint" data-testid="role-help">{d.roleHelp[role]}</span>
      </label>
      <label className="field">{d.department}<input className="input" name="department" maxLength={80} dir="auto" /></label>
      <button className="btn" disabled={pending}>{d.invite}</button>
      {state?.ok && <p role="status" data-testid="invite-ok">{d.invited}</p>}
      {err && <p className="field-error" role="alert" data-testid="invite-error">{fieldErr ?? (err === "invalid" ? d.inviteInvalid : d.errorGeneric)}</p>}
    </AppForm>
  );
}
