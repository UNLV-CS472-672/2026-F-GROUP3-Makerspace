import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import {
  Form,
  Link,
  useActionData,
  useLoaderData,
  useSearchParams,
} from "@remix-run/react";
import { useEffect, useRef, type Ref } from "react";

import { setUserPassword, verifyLogin } from "~/models/user.server";
import { getUser } from "~/session.server";
import { MIN_PASSWORD_LENGTH, safeRedirect, validatePassword } from "~/utils";

// Signed-out visitors are sent to log in first and come back here afterwards.
async function requireSignedIn(request: Request) {
  const user = await getUser(request);
  if (!user) {
    const url = new URL(request.url);
    throw redirect(
      `/login?redirectTo=${encodeURIComponent(url.pathname + url.search)}`,
    );
  }
  return user;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const user = await requireSignedIn(request);
  // True right after a super admin reset this account's password. The admin
  // page sends such users here until they pick a password of their own.
  return json({ mustChange: user.mustChangePassword });
};

interface Errors {
  currentPassword?: string;
  newPassword?: string;
  confirmPassword?: string;
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const user = await requireSignedIn(request);

  const formData = await request.formData();
  // Passwords are used exactly as typed (never trimmed).
  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");
  const redirectTo = safeRedirect(formData.get("redirectTo"), "/admin");

  const errors: Errors = {};

  if (currentPassword.length === 0) {
    errors.currentPassword = "Current password is required";
  } else if (!(await verifyLogin(user.email, currentPassword))) {
    errors.currentPassword = "Current password is incorrect";
  }

  const problem = validatePassword(newPassword);
  if (problem) {
    errors.newPassword = problem;
  } else if (newPassword === currentPassword) {
    errors.newPassword = "Choose a password different from your current one";
  }

  if (!errors.newPassword && confirmPassword !== newPassword) {
    errors.confirmPassword = "The two passwords do not match";
  }

  if (Object.keys(errors).length > 0) {
    return json({ errors }, { status: 400 });
  }

  // Also clears the "must change" flag, so the admin page lets them in.
  await setUserPassword(user.id, newPassword, false);

  return redirect(redirectTo);
};

export const meta: MetaFunction = () => [{ title: "Change Password" }];

const INPUT_STYLE = {
  background: "#111111",
  border: "1px solid #333",
  fontSize: "16px",
} as const;

function PasswordField({
  id,
  label,
  autoComplete,
  error,
  inputRef,
  focusOnLoad,
  hint,
}: {
  id: string;
  label: string;
  autoComplete: string;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
  focusOnLoad?: boolean;
  hint?: string;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-2 block text-xs uppercase tracking-widest"
        style={{ fontFamily: "Oswald, sans-serif", color: "#888888" }}
      >
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        name={id}
        type="password"
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus={focusOnLoad}
        autoComplete={autoComplete}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-error`}
        className="w-full rounded-sm px-4 py-3 text-white placeholder-white/20 focus:outline-none"
        style={INPUT_STYLE}
        onFocus={(e) => (e.target.style.borderColor = "#B10202")}
        onBlur={(e) => (e.target.style.borderColor = "#333")}
      />
      {hint ? (
        <p className="mt-2 text-xs" style={{ color: "#888888" }}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <div
          className="mt-2 rounded-sm px-4 py-3 text-sm"
          id={`${id}-error`}
          role="alert"
          style={{
            background: "#2a0000",
            border: "1px solid #5a0000",
            color: "#ff8080",
          }}
        >
          {error}
        </div>
      ) : null}
    </div>
  );
}

export default function ChangePasswordPage() {
  const { mustChange } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get("redirectTo") || "/admin";
  const errors: Errors = actionData?.errors ?? {};
  const currentRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (errors.currentPassword) currentRef.current?.focus();
    else if (errors.newPassword) newRef.current?.focus();
  }, [errors.currentPassword, errors.newPassword]);

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ background: "#111111" }}
    >
      {/* Header bar (same as the login and scanner pages) */}
      <header
        style={{ background: "#B10202" }}
        className="flex items-center gap-4 px-8 py-4"
      >
        <div className="flex items-center gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold"
            style={{
              fontFamily: "Oswald, sans-serif",
              color: "#B10202",
              fontSize: "11px",
              lineHeight: 1,
              textAlign: "center",
              letterSpacing: "0.05em",
            }}
          >
            UNLV
          </div>
          <div>
            <p
              className="text-xs uppercase tracking-widest text-white/70"
              style={{ fontFamily: "Oswald, sans-serif" }}
            >
              University of Nevada, Las Vegas
            </p>
            <p
              className="text-sm font-semibold text-white"
              style={{
                fontFamily: "Oswald, sans-serif",
                letterSpacing: "0.08em",
              }}
            >
              MAKERSPACE ACCESS SYSTEM
            </p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-6">
          {mustChange ? null : (
            <Link
              to="/admin"
              className="text-xs uppercase tracking-widest text-white/60 transition-colors hover:text-white"
              style={{ fontFamily: "Oswald, sans-serif" }}
            >
              ← Admin
            </Link>
          )}
          {/* Logging out changes the session, so it must be a POST. */}
          <Form method="post" action="/logout">
            <button
              type="submit"
              className="text-xs uppercase tracking-widest text-white/60 transition-colors hover:text-white"
              style={{ fontFamily: "Oswald, sans-serif" }}
            >
              Log out
            </button>
          </Form>
        </div>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
        <div
          className="w-full max-w-md rounded-sm"
          style={{ background: "#1c1c1c", border: "1px solid #2a2a2a" }}
        >
          <div
            className="h-1 w-full rounded-t-sm"
            style={{ background: "#B10202" }}
          />

          <div className="p-8">
            <h1
              className="mb-1 text-2xl font-semibold text-white"
              style={{
                fontFamily: "Oswald, sans-serif",
                letterSpacing: "0.05em",
              }}
            >
              CHANGE PASSWORD
            </h1>
            <p className="mb-8 text-sm" style={{ color: "#666666" }}>
              {mustChange
                ? "A super admin reset your password. Choose a new one that only you know to continue."
                : "Choose a new password. Changing it regularly keeps your account safe."}
            </p>

            <Form method="post" className="space-y-4">
              <PasswordField
                id="currentPassword"
                label={mustChange ? "Temporary password" : "Current password"}
                autoComplete="current-password"
                error={errors.currentPassword}
                inputRef={currentRef}
                focusOnLoad
              />
              <PasswordField
                id="newPassword"
                label="New password"
                autoComplete="new-password"
                error={errors.newPassword}
                inputRef={newRef}
                hint={`At least ${MIN_PASSWORD_LENGTH} characters, with a letter and a number.`}
              />
              <PasswordField
                id="confirmPassword"
                label="Confirm new password"
                autoComplete="new-password"
                error={errors.confirmPassword}
              />

              <input type="hidden" name="redirectTo" value={redirectTo} />
              <button
                type="submit"
                className="w-full rounded-sm py-3 font-semibold uppercase tracking-widest text-white transition-all hover:opacity-90"
                style={{
                  fontFamily: "Oswald, sans-serif",
                  letterSpacing: "0.15em",
                  background: "#B10202",
                  fontSize: "15px",
                }}
              >
                Change password
              </button>
            </Form>
          </div>
        </div>

        <p className="mt-8 text-center text-xs" style={{ color: "#444" }}>
          Access is logged per university policy.{" "}
          <span style={{ color: "#666" }}>Unauthorized use is prohibited.</span>
        </p>
      </main>
    </div>
  );
}
