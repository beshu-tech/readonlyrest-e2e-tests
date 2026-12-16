import { Loader } from './Loader';
import { kibanaVersion, requiredBaseUrl } from '../helpers';
import { sessionEndCompleted } from '../sessionEnd';
import { adminCredentials, BasicCredentials } from '../helpers/credentials';

export class Login {
  static fillLoginPageWithWrongCredentials() {
    Login.fillLoginPageWith('wrong_username:wrong_password');
  }

  static suppressPostLoginNotices() {
    cy.setCookie('rorIgnoreActivationKeyInfo', 'true');
    cy.on('url:changed', () => {
      sessionStorage.setItem('ror:ignoreKeyExpirationInfo', 'true');
      localStorage.setItem('home:welcome:show', 'false');
      if (kibanaVersion.gte('9.6.0')) {
        // Kibana 9.6.0 opens Discover in ES|QL mode by default. This value keeps the classic data view mode.
        localStorage.setItem(
          'discover.defaultQueryMode',
          JSON.stringify({ currentMode: 'classic', defaultMode: 'esql' })
        );
      }
    });
  }

  static initialization({
    credentials,
    visitedUrl,
    finishUrl
  }: { credentials?: BasicCredentials; visitedUrl?: string; finishUrl?: string } = {}) {
    Login.suppressPostLoginNotices();
    Login.signIn({ credentials, visitedUrl });
    Loader.loading(finishUrl);
  }

  static signIn({
    credentials = adminCredentials,
    visitedUrl = requiredBaseUrl()
  }: {
    credentials?: BasicCredentials;
    visitedUrl?: string;
  } = {}) {
    cy.visit(visitedUrl);
    Login.fillLoginPageWith(credentials);
  }

  static fillLoginPageWith(credentials: BasicCredentials) {
    // A password can hold a colon, so only the first one separates.
    const separator = credentials.indexOf(':');
    const username = credentials.slice(0, separator);
    const password = credentials.slice(separator + 1);
    cy.get('#form-username', { timeout: 30000 }).should('be.visible');
    sessionEndCompleted();
    cy.get('#form-username').type(username);
    cy.get('#form-password').type(password, { log: false });

    // The login page disables the button while a login request runs.
    cy.get('#form-submit').should('not.be.disabled').click();
  }

  static verifyLoginPageTitle(title: string) {
    cy.log('Verify login page title');

    cy.contains(title);
  }
}
