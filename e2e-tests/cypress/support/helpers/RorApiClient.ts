import { EnvName } from '../types';
import { kibanaCredentials } from './credentials';
import { withEckAccessRules } from './eckAccessRules';

export class RorApiClient {
  public configureRorIndexMainSettings(
    fixtureYamlFileName: string
  ): Cypress.Chainable<{ status: string; message: string }> {
    return cy
      .fixture(fixtureYamlFileName)
      .then(yamlContent => this.settingsForCurrentEnv(`${yamlContent}`))
      .then(settings =>
        cy.esPost<{ status: string; message: string }>({
          endpoint: '_readonlyrest/admin/config',
          credentials: kibanaCredentials,
          payload: {
            settings
          }
        })
      )
      .then(result => {
        // ReadonlyREST answers a rejected config with HTTP 200 and status "ko", and keeps the
        // settings it had. Loading the settings that are already active is also a "ko".
        const loaded = result.status === 'ok' || result.message === 'Current settings are already loaded';
        expect(loaded, `${fixtureYamlFileName} loaded: ${result.message}`).to.equal(true);
      });
  }

  private settingsForCurrentEnv(settingsYaml: string): Cypress.Chainable<string> {
    if (Cypress.env('envName') !== EnvName.ECK_ROR) {
      return cy.wrap(settingsYaml, { log: false });
    }
    return cy.fixture('eckAccessRules.yaml').then(eckRulesYaml => withEckAccessRules(settingsYaml, `${eckRulesYaml}`));
  }

  // Test settings stay active until their TTL ends, also after the spec that loaded them. Invalidating
  // settings that are not active also answers "OK".
  public invalidateTestSettings() {
    cy.esDelete<{ status: string; message: string }>({
      endpoint: '_readonlyrest/admin/config/test',
      credentials: kibanaCredentials
    }).then(result => {
      expect(result.status, `Test ACL invalidated: ${result.message}`).to.equal('OK');
    });
  }

  // ReadonlyREST answers a rejected Test ACL with HTTP 200 and status "FAILED", and keeps the
  // settings it had. Loading the settings that are already active is also a "FAILED".
  public configureRorIndexTestSettings(fixtureYamlFileName: string, ttlInSeconds: number): Cypress.Chainable<void> {
    return cy.fixture(fixtureYamlFileName).then(yamlContent => {
      cy.esPost<{ status: string; message: string }>({
        endpoint: '_readonlyrest/admin/config/test',
        credentials: kibanaCredentials,
        payload: {
          settings: `${yamlContent}`,
          ttl: `${ttlInSeconds} sec`
        }
      }).then(result => {
        const loaded = result.status === 'OK' || result.message === 'Current settings are already loaded';
        expect(loaded, `${fixtureYamlFileName} loaded as Test ACL: ${result.message}`).to.equal(true);
      });
    });
  }

  // ReadonlyREST answers a rejected auth mock with HTTP 200 and a status other than "OK", for
  // example when no Test ACL is active or the Test ACL does not use the mocked service.
  public configureRorAuthMockSettings(fixtureJsonFileName: string): Cypress.Chainable<void> {
    return cy.fixture(fixtureJsonFileName).then(content => {
      cy.esPost<{ status: string; message: string }>({
        endpoint: '_readonlyrest/admin/config/test/authmock',
        credentials: kibanaCredentials,
        payload: content
      }).then(result => {
        expect(result.status, `${fixtureJsonFileName} auth mock status: ${result.message}`).to.equal('OK');
      });
    });
  }

  // The main settings that ReadonlyREST keeps in its index, as YAML.
  public getRorIndexMainSettings(): Cypress.Chainable<string> {
    return cy
      .esGet<{ status: string; message: string }>({
        endpoint: '_readonlyrest/admin/config',
        credentials: kibanaCredentials
      })
      .then(response => {
        expect(response.status, `index settings status: ${response.message}`).to.equal('ok');
        return response.message;
      });
  }

  // Status is TEST_SETTINGS_PRESENT, TEST_SETTINGS_INVALIDATED or TEST_SETTINGS_NOT_CONFIGURED.
  public getRorTestSettingsStatus(): Cypress.Chainable<string> {
    return cy
      .esGet<{ status: string }>({
        endpoint: '_readonlyrest/admin/config/test',
        credentials: kibanaCredentials
      })
      .its('status');
  }
}

export const rorApiClient = new RorApiClient();
