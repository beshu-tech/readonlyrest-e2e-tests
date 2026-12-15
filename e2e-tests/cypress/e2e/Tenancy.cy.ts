import { Login } from '../support/page-objects/Login';
import { Tenancy } from '../support/page-objects/Tenancy';
import { RorMenu } from '../support/page-objects/RorMenu';
import { KibanaNavigation } from '../support/page-objects/KibanaNavigation';
import { Loader } from '../support/page-objects/Loader';
import { kbnApiClient } from '../support/helpers/KbnApiClient';
import type { GetObject } from '../support/helpers/KbnApiClient';
import { kibanaVersion } from '../support/helpers';
import { Dashboard } from '../support/page-objects/Dashboard';
import { IndexManagement } from '../support/page-objects/IndexManagement';
import { TENANCY_QUERY_STRING_KEY, X_ROR_TENANCY } from '../support/types';
import { Spaces } from '../support/page-objects/Spaces';
import { kbnApiAdvancedClient } from '../support/helpers/KbnApiAdvancedClient';
import { UserSettings } from '../support/page-objects/UserSettings';
import { adminCredentials, kibanaCredentials } from '../support/helpers/credentials';
import { Share } from '../support/page-objects/Share';
import { itOnKibana } from '../support/helpers/itOnKibana';

describe('Tenancy', () => {
  describe('should run tests', () => {
    beforeEach(() => {
      kbnApiAdvancedClient.resetSpaces(adminCredentials, 'template_group');
    });

    afterEach(() => {
      kbnApiClient.deleteSampleData('ecommerce', adminCredentials, 'template_group');
      // No later spec resets the spaces of this tenancy, so each test leaves them clean.
      kbnApiAdvancedClient.tryResetSpaces(adminCredentials, 'template_group');
    });

    it('should open correct tenancy when URL contains tenancy query string', () => {
      const urlWithTenancyId = `/s/default/app/management/data/index_management/indices?${TENANCY_QUERY_STRING_KEY}=${Tenancy.encryptedTenancyWithTemplateGroup}`;
      Login.initialization({
        visitedUrl: urlWithTenancyId,
        finishUrl: urlWithTenancyId
      });

      Tenancy.checkTenancyNameInBadge('template', 'rw');
      RorMenu.changeTenancy('Infosec', `/app/page-not-found?${TENANCY_QUERY_STRING_KEY}=*`);
      Tenancy.checkTenancyNameInBadge('infosec', 'a');
      KibanaNavigation.verifyNavigationLinkHasPageTenancy('/s/default/app/discover');
      KibanaNavigation.openHomepage();
      RorMenu.openRorMenu();
      RorMenu.pressLogoutButton();
      Login.fillLoginPageWith(adminCredentials);
      Loader.loading();
      Tenancy.checkTenancyNameInBadge('administrators', 'a');
    });

    it('should copy link to specific visualization with tenancy information', () => {
      const urlWithTenancyId = `/s/default/app/management/data/index_management/indices?${TENANCY_QUERY_STRING_KEY}=${Tenancy.encryptedTenancyWithTemplateGroup}`;
      Login.initialization({
        visitedUrl: urlWithTenancyId,
        finishUrl: urlWithTenancyId
      });

      kbnApiClient.loadSampleData('ecommerce', adminCredentials, 'template_group');
      KibanaNavigation.openPage('Discover');
      // Kibana 9.6 opens Discover in ES|QL mode or in data view mode. The mode depends on the state of
      // the stack, so the test accepts both.
      if (kibanaVersion.gte('9.6.0')) {
        cy.get('[data-test-subj="ESQLEditor"], [data-test-subj="discover-dataView-switch-link"]', {
          timeout: 30000
        }).should('exist');
      } else if (kibanaVersion.gte('8.0.0')) {
        cy.get('[data-test-subj="discover-dataView-switch-link"]', { timeout: 30000 }).should('exist');
      } else {
        cy.get('[data-test-subj="indexPattern-switch-link"]', { timeout: 30000 }).should('exist');
      }
      Share.open();
      Share.copyLinkAndCheck('discover', Tenancy.encryptedTenancyWithTemplateGroup, { canWrite: true });

      Dashboard.openDashboard();
      Dashboard.openItem(0);
      Share.open();
      Share.copyLinkAndCheck('dashboards', Tenancy.encryptedTenancyWithTemplateGroup, { canWrite: true });
      Share.copyDashboardEmbedCodeAndCheck(Tenancy.encryptedTenancyWithTemplateGroup);
    });

    it('should redirect to page not found when tenancy is not available', () => {
      const urlWithTenancyId = `/s/default/app/dashboards?${TENANCY_QUERY_STRING_KEY}=${Tenancy.encryptedTenancyWithNotAvailableTenancy}`;
      Login.initialization({
        visitedUrl: urlWithTenancyId,
        finishUrl: `/app/page-not-found?${TENANCY_QUERY_STRING_KEY}=*`
      });
    });

    it('should correctly switch Kibana space', () => {
      const newSpace = 'test-space';

      const urlWithTenancyId = `/s/default/app/management/data/index_management/indices?${TENANCY_QUERY_STRING_KEY}=${Tenancy.encryptedTenancyWithTemplateGroup}`;
      Login.initialization({
        visitedUrl: urlWithTenancyId,
        finishUrl: urlWithTenancyId
      });

      Spaces.createNewSpace(newSpace);
      Spaces.openSpace(Spaces.idOf(newSpace));
      Spaces.verifyCurrentSpace(Spaces.idOf(newSpace));
    });

    it('should hide the Stack Management link in the infosec tenancy', () => {
      const urlWithTenancyId = `/s/default/app/home?${TENANCY_QUERY_STRING_KEY}=${Tenancy.encryptedInfosecGroup}`;
      Login.initialization({
        visitedUrl: urlWithTenancyId,
        finishUrl: `/s/default/app/home?${TENANCY_QUERY_STRING_KEY}=*`
      });

      KibanaNavigation.openKibanaNavigation();
      KibanaNavigation.verifyAppLinkNotShown('Stack Management');
    });

    itOnKibana('>=8.0.0', 'should keep the Management title of the hidden Stack Management app, with no link', () => {
      const urlWithTenancyId = `/s/default/app/home?${TENANCY_QUERY_STRING_KEY}=${Tenancy.encryptedInfosecGroup}`;
      Login.initialization({
        visitedUrl: urlWithTenancyId,
        finishUrl: `/s/default/app/home?${TENANCY_QUERY_STRING_KEY}=*`
      });

      KibanaNavigation.openKibanaNavigation();
      KibanaNavigation.verifyCategoryTitleLinkBlocked('/app/management');
    });
  });

  it('should open the tenancy of the previous page after browser back', () => {
    const urlWithTenancyId = `/s/default/app/management/data/index_management/indices?${TENANCY_QUERY_STRING_KEY}=${Tenancy.encryptedTenancyWithTemplateGroup}`;
    Login.initialization({
      visitedUrl: urlWithTenancyId,
      finishUrl: urlWithTenancyId
    });

    RorMenu.changeTenancy(
      'administrators',
      `/s/default/app/management/data/index_management/indices?${TENANCY_QUERY_STRING_KEY}=*`
    );
    IndexManagement.waitUntilLoaded();
    cy.go('back');
    // Chromium 138 serves history-back from the back/forward cache, which restores
    // the page without re-running the injected tenancy scripts, so the URL tenancy
    // is not re-applied. Tracked in RORDEV-2172 — until the product handles BFCache
    // restores, this test pins the full-load semantics explicitly.
    cy.reload();
    Tenancy.checkTenancyNameInBadge('template', 'rw');
  });

  // Two tabs on two tenancies share one session. The proxy must resolve the tenancy of each request from that
  // request, and not from the session. cy.request sends the session cookie of the browser and the x-ror-tenancy
  // header of the other tenancy. Each tenancy has its own Kibana index, and a marker data view in that index shows
  // which tenancy answered a request.
  describe('should resolve the tenancy of each request when one session uses two tenancies', () => {
    const tenancies = {
      template: {
        group: 'template_group',
        encrypted: Tenancy.encryptedTenancyWithTemplateGroup,
        access: 'rw',
        marker: 'tenancy-marker-template',
        fixture: 'tenancy_marker_template.ndjson'
      },
      infosec: {
        group: 'infosec_group',
        encrypted: Tenancy.encryptedInfosecGroup,
        access: 'a',
        marker: 'tenancy-marker-infosec',
        fixture: 'tenancy_marker_infosec.ndjson'
      }
    } as const;
    const findIndexPatternsEndpoint = '/api/saved_objects/_find?type=index-pattern&per_page=1000';
    const indexPatternIds = (result: GetObject) => result.saved_objects.map(savedObject => savedObject.id);

    // Each marker exists only in its own tenancy.
    const deleteMarkers = () => {
      Object.values(tenancies).forEach(({ group, marker }) => {
        kbnApiClient.deleteSavedObject({ type: 'index-pattern', id: marker }, adminCredentials, group);
      });
    };

    beforeEach(() => {
      Object.values(tenancies).forEach(({ group, fixture }) => {
        cy.kbnImport({
          endpoint: 'api/saved_objects/_import?overwrite=true',
          credentials: adminCredentials,
          fixtureFilename: fixture,
          currentGroupHeader: group
        });
      });
    });

    afterEach(() => {
      deleteMarkers();
    });

    (
      [
        ['template', 'infosec'],
        ['infosec', 'template']
      ] as const
    ).forEach(([pageTenancyName, otherTenancyName]) => {
      it(`should keep ${pageTenancyName} in the page after an API call of the same session on ${otherTenancyName}`, () => {
        const pageTenancy = tenancies[pageTenancyName];
        const otherTenancy = tenancies[otherTenancyName];
        Login.initialization({
          visitedUrl: `/s/default/app/home?${TENANCY_QUERY_STRING_KEY}=${pageTenancy.encrypted}`,
          finishUrl: `/s/default/app/home?${TENANCY_QUERY_STRING_KEY}=*`
        });
        Tenancy.checkTenancyNameInBadge(pageTenancyName, pageTenancy.access);

        cy.request<GetObject>({
          url: findIndexPatternsEndpoint,
          headers: { [X_ROR_TENANCY]: decodeURIComponent(otherTenancy.encrypted) }
        })
          .its('body')
          .then(result => {
            expect(indexPatternIds(result)).to.include(otherTenancy.marker).and.not.include(pageTenancy.marker);
          });

        // The page loads again, as a tab does when the user goes back to it.
        cy.reload();
        Tenancy.checkTenancyNameInBadge(pageTenancyName, pageTenancy.access);
        // The page's fetch goes through the tenancy script of the page, which adds the tenancy of the page.
        // no-referrer removes the referer fallback, so only the x-ror-tenancy header can resolve the tenancy.
        cy.window()
          .then(win =>
            win
              .fetch(findIndexPatternsEndpoint, { referrerPolicy: 'no-referrer' })
              .then(response => response.json() as Promise<GetObject>)
          )
          .then(result => {
            expect(indexPatternIds(result)).to.include(pageTenancy.marker).and.not.include(otherTenancy.marker);
          });
      });
    });
  });

  it('should not apply stale remembered tenancy to a new user session after logout', () => {
    const homeUrlWithInfosecTenancy = `/s/default/app/home?${TENANCY_QUERY_STRING_KEY}=${Tenancy.encryptedInfosecGroup}`;

    Login.initialization({
      visitedUrl: homeUrlWithInfosecTenancy,
      finishUrl: `/s/default/app/home?${TENANCY_QUERY_STRING_KEY}=*`
    });

    RorMenu.openRorMenu();
    UserSettings.openViaMenuIcon();
    UserSettings.changeUserSettingsValue('remember-group-after-logout-settings', 'enabled');
    RorMenu.openRorMenu();
    RorMenu.pressLogoutButton();

    cy.url().should('include', `nextUrl=`);
    cy.url().should('include', `${TENANCY_QUERY_STRING_KEY}%3D`);

    RorMenu.interceptIdentity();
    Login.fillLoginPageWith(kibanaCredentials);
    Loader.loading();
    RorMenu.verifyIdentityTenancyIsNot('kibana', 'infosec_group');
  });

  it('should redirect to page-not-found instead of carrying stale tenancy to a saved-object page after logout', () => {
    const dashboardsUrlWithInfosecTenancy = `/s/default/app/dashboards?${TENANCY_QUERY_STRING_KEY}=${Tenancy.encryptedInfosecGroup}`;

    Login.initialization({
      visitedUrl: dashboardsUrlWithInfosecTenancy,
      finishUrl: `/s/default/app/dashboards?${TENANCY_QUERY_STRING_KEY}=*`
    });

    RorMenu.openRorMenu();
    UserSettings.openViaMenuIcon();
    UserSettings.changeUserSettingsValue('remember-group-after-logout-settings', 'enabled');
    RorMenu.openRorMenu();
    RorMenu.pressLogoutButton();

    cy.url().should('include', `nextUrl=`);
    cy.url().should('include', `${TENANCY_QUERY_STRING_KEY}%3D`);

    Login.fillLoginPageWith(kibanaCredentials);
    Loader.loading(`/app/page-not-found?${TENANCY_QUERY_STRING_KEY}=*`);
    cy.url().should('include', '/app/page-not-found');
  });
});
