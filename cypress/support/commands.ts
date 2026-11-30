import { faker } from "@faker-js/faker";
/// <reference types="cypress" />

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cypress {
    interface Chainable {
      /**
       * Logs in with a random user. Yields the user and adds an alias to the user
       *
       * @returns {typeof login}
       * @memberof Chainable
       * @example
       *    cy.login()
       * @example
       *    cy.login({ email: 'whatever@example.com' })
       */
      login: typeof login;

      /**
       * Logs in as a mock admin user. Used for admin-route E2E tests.
       *
       * @returns {typeof loginAsAdmin}
       * @memberof Chainable
       * @example
       *    cy.loginAsAdmin()
       * @example
       *    cy.loginAsAdmin({ email: 'cypress-admin@example.com' })
       */
      loginAsAdmin: typeof loginAsAdmin;

      /**
       * Deletes the current @user
       *
       * @returns {typeof cleanupUser}
       * @memberof Chainable
       * @example
       *    cy.cleanupUser()
       * @example
       *    cy.cleanupUser({ email: 'whatever@example.com' })
       */
      cleanupUser: typeof cleanupUser;

      /**
       * Approves an email for sign-up, as a super admin would. /join refuses
       * emails that have not been approved.
       *
       * @returns {typeof approveSignup}
       * @memberof Chainable
       * @example
       *    cy.approveSignup('whatever@example.com')
       */
      approveSignup: typeof approveSignup;

      /**
       * Extends the standard visit command to wait for the page to load
       *
       * @returns {typeof visitAndCheck}
       * @memberof Chainable
       * @example
       *    cy.visitAndCheck('/')
       *  @example
       *    cy.visitAndCheck('/', 500)
       */
      visitAndCheck: typeof visitAndCheck;
    }
  }
}

function login({
  email = faker.internet.email({ provider: "example.com" }),
}: {
  email?: string;
} = {}) {
  cy.then(() => ({ email })).as("user");

  // regular user: no role
  cy.exec(`npx tsx ./cypress/support/create-user.ts "${email}"`).then(
    ({ stdout }) => {
      const cookieValue = stdout
        .replace(/.*<cookie>(?<cookieValue>.*)<\/cookie>.*/s, "$<cookieValue>")
        .trim();
      cy.setCookie("__session", cookieValue);
    },
  );

  return cy.get("@user");
}

function loginAsAdmin({
  email = "cypress-admin@example.com",
}: {
  email?: string;
} = {}) {
  cy.then(() => ({ email })).as("user");

  // admin user: explicit admin role
  cy.exec(`npx tsx ./cypress/support/create-user.ts "${email}" admin`).then(
    ({ stdout }) => {
      const cookieValue = stdout
        .replace(/.*<cookie>(?<cookieValue>.*)<\/cookie>.*/s, "$<cookieValue>")
        .trim();
      cy.setCookie("__session", cookieValue);
    },
  );

  return cy.get("@user");
}

function cleanupUser({ email }: { email?: string } = {}) {
  if (email) {
    deleteUserByEmail(email);
    cy.clearCookie("__session");
    return;
  }

  interface AliasState {
    user?: {
      email?: string;
    };
  };

  const cypressStateApi = Cypress as unknown as {
    state: (key: string) => AliasState | undefined;
  };

  cy.then(() => {
    try {
      return cypressStateApi.state("aliases")?.user;
    } catch {
      return undefined;
    }
  }).then((userAlias) => {
    if (!userAlias) {
      cy.clearCookie("__session");
      return;
    }

    cy.get("@user")
      .then((user) => {
        const currentEmail = (user as { email?: string }).email;
        if (currentEmail) {
          deleteUserByEmail(currentEmail);
        }
      })
      .then(() => {
        cy.clearCookie("__session");
      });
  });
}

function approveSignup(email: string) {
  cy.exec(`npx tsx ./cypress/support/approve-signup.ts "${email}"`);
}

function deleteUserByEmail(email: string) {
  cy.exec(`npx tsx ./cypress/support/delete-user.ts "${email}"`);
  cy.clearCookie("__session");
}

// We're waiting a second because of this issue happen randomly
// https://github.com/cypress-io/cypress/issues/7306
// Also added custom types to avoid getting detached
// https://github.com/cypress-io/cypress/issues/7306#issuecomment-1152752612
function visitAndCheck(url: string, waitTime = 1000) {
  cy.visit(url);
  cy.location("pathname").should("contain", url).wait(waitTime);
}

export const registerCommands = () => {
  Cypress.Commands.add("login", login);
  Cypress.Commands.add("loginAsAdmin", loginAsAdmin);
  Cypress.Commands.add("cleanupUser", cleanupUser);
  Cypress.Commands.add("approveSignup", approveSignup);
  Cypress.Commands.add("visitAndCheck", visitAndCheck);
};
