import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  MetaFunction,
} from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { Form, Link, useActionData, useSearchParams } from "@remix-run/react";
import { useEffect, useRef } from "react";

import { prisma } from "~/db.server";
import { verifyLogin } from "~/models/user.server";
import { createUserSession, getUserId } from "~/session.server";
import { safeRedirect, validateEmail } from "~/utils";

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
  const remember = formData.get("remember");

  if (!validateEmail(rawEmail)) {
    return json(
      { errors: { email: "Email is invalid", password: null } },
      { status: 400 },
    );
  }

  // Accounts are created with lowercase emails (see /join), so match that.
  const email = rawEmail.trim().toLowerCase();

  if (typeof password !== "string" || password.length === 0) {
    return json(
      { errors: { email: null, password: "Password is required" } },
      { status: 400 },
    );
  }

  if (password.length < 8) {
    return json(
      { errors: { email: null, password: "Password is too short" } },
      { status: 400 },
    );
  }

  const user = await verifyLogin(email, password);
  await prisma.adminLog.create({
  data: {
    email,
    success: user !== null,
    userId: user?.id,
  },
  });

  if (!user) {
    return json(
      { errors: { email: "Invalid email or password", password: null } },
      { status: 400 },
    );
  }

  return createUserSession({
    redirectTo,
    remember: remember === "on" ? true : false,
    request,
    userId: user.id,
  });
};

export const meta: MetaFunction = () => [{ title: "Login" }];

const INPUT_STYLE = {
  background: "#111111",
  border: "1px solid #333",
  fontSize: "16px",
} as const;

export default function LoginPage() {
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get("redirectTo") || "/admin";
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
              STAFF LOGIN
            </h1>
            <p className="mb-8 text-sm" style={{ color: "#666666" }}>
              Sign in to manage students, machines and certifications.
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
                  autoComplete="current-password"
                  aria-invalid={actionData?.errors?.password ? true : undefined}
                  aria-describedby="password-error"
                  className="w-full rounded-sm px-4 py-3 text-white placeholder-white/20 focus:outline-none"
                  style={INPUT_STYLE}
                  onFocus={(e) => (e.target.style.borderColor = "#B10202")}
                  onBlur={(e) => (e.target.style.borderColor = "#333")}
                />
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
                Log in
              </button>

              <div className="flex items-center justify-between pt-2">
                <div className="flex items-center">
                  <input
                    id="remember"
                    name="remember"
                    type="checkbox"
                    className="h-4 w-4 rounded border-gray-600 bg-transparent"
                    style={{ accentColor: "#B10202" }}
                  />
                  <label
                    htmlFor="remember"
                    className="ml-2 block text-sm text-gray-400"
                  >
                    Remember me
                  </label>
                </div>
                <div className="text-center text-sm text-gray-500">
                  Have an approved email?{" "}
                  <Link
                    className="underline transition-colors hover:text-white"
                    style={{ color: "#ff8080" }}
                    to={{
                      pathname: "/join",
                      search: searchParams.toString(),
                    }}
                  >
                    Sign up
                  </Link>
                </div>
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
