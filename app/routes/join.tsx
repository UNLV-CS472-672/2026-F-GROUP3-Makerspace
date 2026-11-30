import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { Form, Link, useActionData, useSearchParams } from "@remix-run/react";
import { useEffect, useRef } from "react";

import { createUserFromInvite } from "~/models/user.server";
import { createUserSession, getUserId } from "~/session.server";
import {
  MIN_PASSWORD_LENGTH,
  safeRedirect,
  validateEmail,
  validatePassword,
} from "~/utils";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const userId = await getUserId(request);
  if (userId) return redirect("/");
  return json({});
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const formData = await request.formData();
  const rawEmail = formData.get("email");
  const password = formData.get("password");
  const redirectTo = safeRedirect(formData.get("redirectTo"), "/");

  if (!validateEmail(rawEmail)) {
    return json(
      { errors: { email: "Email is invalid", password: null } },
      { status: 400 },
    );
  }

  // Invites are stored lowercase, so compare lowercase.
  const email = rawEmail.trim().toLowerCase();

  if (typeof password !== "string" || password.length === 0) {
    return json(
      { errors: { email: null, password: "Password is required" } },
      { status: 400 },
    );
  }

  const passwordProblem = validatePassword(password);
  if (passwordProblem) {
    return json(
      { errors: { email: null, password: passwordProblem } },
      { status: 400 },
    );
  }

  // Sign-up is invite-only. The account is created (always as "staff") only if
  // a super admin has approved this email, and the approval is used up.
  const result = await createUserFromInvite(email, password);

  if (result.status === "not-invited") {
    return json(
      {
        errors: {
          email:
            "This email has not been approved for sign-up. Ask a Makerspace super admin to approve it.",
          password: null,
        },
      },
      { status: 403 },
    );
  }

  if (result.status === "exists") {
    return json(
      {
        errors: {
          email: "A user already exists with this email",
          password: null,
        },
      },
      { status: 400 },
    );
  }

  return createUserSession({
    redirectTo,
    remember: false,
    request,
    userId: result.user.id,
  });
};

export const meta: MetaFunction = () => [{ title: "Sign Up" }];

const INPUT_STYLE = {
  background: "#111111",
  border: "1px solid #333",
  fontSize: "16px",
} as const;

export default function Join() {
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get("redirectTo") ?? undefined;
  const actionData = useActionData<typeof action>();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (actionData?.errors?.email) {
      emailRef.current?.focus();
    } else if (actionData?.errors?.password) {
      passwordRef.current?.focus();
    }
  }, [actionData]);

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ background: "#111111" }}
    >
      {/* Header bar (same as the scanner page) */}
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
        <div className="ml-auto">
          <Link
            to="/"
            className="text-xs uppercase tracking-widest text-white/60 transition-colors hover:text-white"
            style={{ fontFamily: "Oswald, sans-serif" }}
          >
            ← Scanner
          </Link>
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
              STAFF SIGN UP
            </h1>
            <p className="mb-8 text-sm" style={{ color: "#666666" }}>
              Only emails approved by a Makerspace super admin can create an
              account.
            </p>

            <Form method="post" className="space-y-4">
              <div>
                <label
                  htmlFor="email"
                  className="mb-2 block text-xs uppercase tracking-widest"
                  style={{ fontFamily: "Oswald, sans-serif", color: "#888888" }}
                >
                  Email address
                </label>
                <input
                  ref={emailRef}
                  id="email"
                  required
                  // eslint-disable-next-line jsx-a11y/no-autofocus
                  autoFocus={true}
                  name="email"
                  type="email"
                  autoComplete="email"
                  aria-invalid={actionData?.errors?.email ? true : undefined}
                  aria-describedby="email-error"
                  className="w-full rounded-sm px-4 py-3 text-white placeholder-white/20 focus:outline-none"
                  style={INPUT_STYLE}
                  onFocus={(e) => (e.target.style.borderColor = "#B10202")}
                  onBlur={(e) => (e.target.style.borderColor = "#333")}
                />
                {actionData?.errors?.email ? (
                  <div
                    className="mt-2 rounded-sm px-4 py-3 text-sm"
                    id="email-error"
                    role="alert"
                    style={{
                      background: "#2a0000",
                      border: "1px solid #5a0000",
                      color: "#ff8080",
                    }}
                  >
                    {actionData.errors.email}
                  </div>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="mb-2 block text-xs uppercase tracking-widest"
                  style={{ fontFamily: "Oswald, sans-serif", color: "#888888" }}
                >
                  Password
                </label>
                <input
                  id="password"
                  ref={passwordRef}
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  aria-invalid={actionData?.errors?.password ? true : undefined}
                  aria-describedby="password-error"
                  className="w-full rounded-sm px-4 py-3 text-white placeholder-white/20 focus:outline-none"
                  style={INPUT_STYLE}
                  onFocus={(e) => (e.target.style.borderColor = "#B10202")}
                  onBlur={(e) => (e.target.style.borderColor = "#333")}
                />
                <p className="mt-2 text-xs" style={{ color: "#888888" }}>
                  At least {MIN_PASSWORD_LENGTH} characters, with a letter and a
                  number.
                </p>
                {actionData?.errors?.password ? (
                  <div
                    className="mt-2 rounded-sm px-4 py-3 text-sm"
                    id="password-error"
                    role="alert"
                    style={{
                      background: "#2a0000",
                      border: "1px solid #5a0000",
                      color: "#ff8080",
                    }}
                  >
                    {actionData.errors.password}
                  </div>
                ) : null}
              </div>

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
                Create Account
              </button>
              <div className="pt-2 text-center text-sm text-gray-500">
                Already have an account?{" "}
                <Link
                  className="underline transition-colors hover:text-white"
                  style={{ color: "#ff8080" }}
                  to={{
                    pathname: "/login",
                    search: searchParams.toString(),
                  }}
                >
                  Log in
                </Link>
              </div>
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
