import { KibanaNavigation } from './KibanaNavigation';
import { TopNav } from './TopNav';
import { kibanaVersion } from '../helpers';
import { SavedObjectsListTable } from './SavedObjectsListTable';

export class Dashboard {
  static openItem(number: number) {
    SavedObjectsListTable.openItem(number);
  }

  /**
   * Waits until each panel of the open dashboard finished rendering, as Kibana reporting does: the
   * viewport gives the panel count in data-shared-items-count, and each panel wrapper
   * (data-shared-item) sets data-render-complete="true" when it is done. Elements inside a panel can
   * carry data-render-complete too, so only the wrappers count. After a filter change the panels keep
   * data-render-complete="true" from the last render until the new search starts, so the page must be
   * quiet first.
   */
  static waitForPanelsRendered() {
    TopNav.waitForPageQuiet();
    cy.get('[data-shared-items-count]', { timeout: 30000 }).should($viewport => {
      const panelCount = Number($viewport.attr('data-shared-items-count'));
      expect(panelCount, 'panel count').to.be.greaterThan(0);
      const renderedCount = $viewport.closest('body').find('[data-shared-item][data-render-complete="true"]').length;
      expect(renderedCount, 'rendered panels').to.be.at.least(panelCount);
    });
  }

  // The failure message gives the title and the error text of each failed panel. The CI log has no other
  // record of which panel failed. The ro CSS of ROR hides the error prompt, so only textContent has the error
  // text. The panel content, not the error, carries data-shared-item, so the title comes from the panel header.
  static verifyNoPanelErrors() {
    cy.get('body').should($body => {
      const panelErrors = $body
        .find('[data-test-subj="embeddableError"]')
        .map((_, error) => {
          const title =
            Cypress.$(error)
              .closest('[data-test-subj="embeddablePanel"]')
              .find('[data-test-subj="embeddablePanelTitle"], [data-test-subj="dashboardPanelTitle"]')
              .first()
              .text()
              .trim() || 'untitled panel';
          return `${title}: ${error.textContent?.trim()}`;
        })
        .get();
      expect(panelErrors, 'panel errors').to.deep.equal([]);
    });
  }

  // Kibana 7.x names the copy action "Clone", and 8.x and later name it "Duplicate".
  static verifyWriteControlsNotShown() {
    cy.log('Dashboard write controls not shown');
    TopNav.verifyControlsNotShown('shareTopNavButton', [
      'dashboardEditMode',
      'dashboardClone',
      'dashboardInteractiveSaveMenuItem'
    ]);
  }

  static verifyDashboardExists(dashboardName: string) {
    cy.log(`Verifying that dashboard "${dashboardName}" exists`);
    cy.get('[data-test-subj*="dashboardListingTitleLink"]').contains(dashboardName).should('exist');
  }

  static verifyDashboardNotExist(dashboardName: string) {
    cy.log(`Verifying that dashboard "${dashboardName}" does not exist`);
    cy.get('[data-test-subj*="dashboardListingTitleLink"]').contains(dashboardName).should('not.exist');
  }

  static openDashboard() {
    cy.log('Open dashboard');
    if (kibanaVersion.gte('8.0.0')) {
      KibanaNavigation.openPage('Dashboards');
    } else {
      KibanaNavigation.openPage('Dashboard');
    }
  }
}
