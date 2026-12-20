"use client";
import { useActionState } from "react";
import { AppForm } from "@/components/app-form";
import { formMsgs, type Dict } from "@/lib/i18n";
import { inviteMember } from "./actions";

export function InviteForm({ d }: { d: Dict }) {
  const [state, action, pending] = useActionState(inviteMember, null);
  return (
    <AppForm action={action} className="form-grid" msgs={formMsgs(d)} testId="invite-form">
      <label className="field">{d.loginEmail}<input className="input" name="email" type="email" dir="ltr" required /></label>
      <label className="field">{d.name}<input className="input" name="displayName" required maxLength={120} /></label>
      <label className="field">{d.role}
        <select className="input" name="role" defaultValue="employee">
          <option value="employee">{d.roleEmployee}</option>
          <option value="manager">{d.roleManager}</option>
          <option value="admin">{d.roleAdmin}</option>
        </select>
      </label>
      <label className="field">{d.department}<input className="input" name="department" maxLength={80} /></label>
      <button className="btn" disabled={pending}>{d.invite}</button>
      {state?.ok && <p role="status">{d.saved} ✓</p>}
      {state && !state.ok && <p className="error" role="alert">{state.error === "exists" ? d.inviteExists : state.error === "invalid" ? d.inviteInvalid : d.errorGeneric}</p>}
    </AppForm>
  );
}
