import { faker } from "@faker-js/faker";

// Demo students come from prisma/seed.ts, which CI runs via
// `prisma migrate reset --force` before starting the server.
const DEMO_STUDENT = {
  name: "Maria Sanchez",
  nsheId: "2001234567",
  rebelCardId: "1001234567",
  certification: "Laser Cutter Safety & Operation",
  machine: "Epilog Fusion Pro 48",
};

// Sign-up requires 10+ characters with a letter and a number. A random faker
// password can occasionally lack a digit, so always add one of each.
const strongPassword = () => `${faker.internet.password()}aA1`;

describe("smoke tests", () => {
  describe("RebelCard check-in", () => {
    it("renders the scan page", () => {
      cy.visitAndCheck("/");

      cy.findByRole("heading", { name: /rebelcard check-in/i });
      cy.findByRole("textbox", { name: /card \/ nshe number/i });
      cy.findByRole("button", { name: /check in/i }).should("be.disabled");
    });

    it("rejects an unknown card", () => {
      cy.visitAndCheck("/");

      cy.findByRole("textbox", { name: /card \/ nshe number/i }).type(
        "0000000000",
      );
      cy.findByRole("button", { name: /check in/i }).click();

      cy.findByText(/rebelcard not recognized/i);
      cy.location("pathname").should("eq", "/");
    });

    it("shows results for a known card", () => {
      cy.visitAndCheck("/");

      cy.findByRole("textbox", { name: /card \/ nshe number/i }).type(
        DEMO_STUDENT.rebelCardId,
      );
      cy.findByRole("button", { name: /check in/i }).click();

      cy.location("pathname").should("eq", `/results/${DEMO_STUDENT.nsheId}`);
      cy.findByRole("heading", {
        name: DEMO_STUDENT.name,
        level: 1,
      }).should("be.visible");
      cy.findByText(new RegExp(DEMO_STUDENT.certification));
      cy.findByText(DEMO_STUDENT.machine);
    });
  });

  describe("admin accounts", () => {
    afterEach(() => {
      cy.cleanupUser();
    });

    it("should refuse an email that has not been approved", () => {
      const email = `${faker.internet.userName()}@example.com`.toLowerCase();
      cy.then(() => ({ email })).as("user");

      cy.visitAndCheck("/join");

      cy.findByRole("textbox", { name: /email/i }).type(email);
      cy.findByLabelText(/password/i).type(strongPassword());
      cy.findByRole("button", { name: /create account/i }).click();

      cy.findByText(/has not been approved/i);
      cy.location("pathname").should("eq", "/join");
    });

    it("should allow you to register", () => {
      const loginForm = {
        // Accounts are stored lowercase, so the cleanup must use lowercase too.
        email: `${faker.internet.userName()}@example.com`.toLowerCase(),
        password: strongPassword(),
      };
      cy.then(() => ({ email: loginForm.email })).as("user");

      // Sign-up is invite-only: a super admin must approve the email first.
      cy.approveSignup(loginForm.email);

      cy.visitAndCheck("/join");

      cy.findByRole("textbox", { name: /email/i }).type(loginForm.email);
      cy.findByLabelText(/password/i).type(loginForm.password);
      cy.findByRole("button", { name: /create account/i }).click();

      cy.location("pathname").should("eq", "/");
      cy.findByRole("heading", { name: /rebelcard check-in/i });
    });

    it("should redirect a logged-in user away from /login", () => {
      cy.login();

      cy.visit("/login");

      cy.location("pathname").should("eq", "/");
      cy.findByRole("heading", { name: /rebelcard check-in/i });
    });
  });

  describe("Admin route", () => {
    afterEach(() => {
      cy.cleanupUser();
    });

    it("allows an admin user to access the admin console", () => {
      cy.loginAsAdmin();
      cy.visit("/admin");
      cy.contains("MAKERSPACE ADMIN CONSOLE").should("be.visible");
    });

    it("redirects a non-authenticated user away from the admin console", () => {
      cy.visit("/admin");
      cy.location("pathname").should("include", "/login");
    });

    it("blocks a non-admin user from the admin console", () => {
      cy.login(); // regular user, no role

      cy.request({
        url: "/admin",
        failOnStatusCode: false,
      }).then((response) => {
        expect(response.status).to.eq(403);
      });
    });
  });
});
