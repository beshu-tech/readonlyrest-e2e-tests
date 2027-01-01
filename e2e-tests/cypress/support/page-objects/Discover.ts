import { KibanaNavigation } from './KibanaNavigation';
import { TopNav } from './TopNav';
import { kibanaVersion } from '../helpers';
import { interceptNext } from '../helpers/interceptNext';
import { recurse } from 'cypress-recurse';
import { StackManagement } from './StackManagement';
import { IndexPattern } from './IndexPattern';

const QUEUED_REPORT_TOAST = 'Queued report for search';
// The hit count test subject differs by Kibana version and Discover layout.
const HITS = '[data-test-subj="discoverQueryHits"], [data-test-subj="unifiedHistogramQueryHits"]';
// Kibana shows this test subject instead when a shard fails or the search errors, and the count is not complete.
const HITS_PARTIAL = '[data-test-subj="discoverQueryHitsPartial"]';

export class Discover {
  static createIndexPattern(indexPatternName: string) {
    cy.log('createIndexPattern');
    createKibanaIndexPattern(indexPatternName);

    if (kibanaVersion.lt('8.8.0')) {
      KibanaNavigation.openPage('Discover');
    }

    Discover.verifyIndexTitle(indexPatternName);
  }

  static saveReport(reportName: string) {
    cy.log('saveReport');
    KibanaNavigation.openPage('Discover');
    cy.get('[data-test-subj=discoverSaveButton]').click();
    cy.get('[data-test-subj=savedObjectTitle]').type(reportName, { delay: 0 });

    const createDiscoverSession = kibanaVersion.gte('9.0.0')
      ? interceptNext('createDiscoverSession', { method: 'POST', url: '**/api/content_management/rpc/create' })
      : undefined;

    cy.get('[data-test-subj=confirmSaveSavedObjectButton]').should('not.be.disabled').click();
    Discover.verifySearchSaved(reportName);

    if (createDiscoverSession) {
      Discover.reopenSavedDiscoverSession(reportName, createDiscoverSession);
    }
  }

  static verifySearchSaved(reportName: string) {
    cy.log('verifySearchSaved');
    cy.contains(`'${reportName}' was saved`, { timeout: 10000 }).should('exist');
  }

  /**
   * On Kibana 9.x, saving a brand-new Discover session does not reliably rebind the active tab
   * to the saved object (the tab keeps its default "Untitled" label even though the session was
   * saved under the right title) - reports generated right after save inherit that stale label.
   * Explicitly navigating to the saved object's own /view/<id> URL forces Discover to reinitialize
   * from the persisted session, which does set the tab label correctly.
   *
   * Sets the hash directly instead of cy.visit()'ing the target URL: Discover's router picks up
   * the route change the same way (it's hash-based), but a hash-only change skips tearing down and
   * re-fetching the whole document/JS bundle. saveReport can run several times in one spec
   * (e.g. Reporting.cy.ts), and the extra full page loads from cy.visit() were heavy enough to
   * crash the Electron renderer on memory-constrained CI runners.
   */
  private static reopenSavedDiscoverSession(reportName: string, createDiscoverSession: `@${string}`) {
    cy.log('reopenSavedDiscoverSession');
    cy.wait(createDiscoverSession).then(({ response }) => {
      const savedId = response?.body?.result?.result?.item?.id;
      expect(savedId, 'id of the saved Discover session in the create response').to.be.a('string').and.not.equal('');

      cy.window().then(win => {
        win.location.hash = `#/view/${savedId}`;
      });
    });
    // The breadcrumb, not any text: the "'<name>' was saved" toast also holds the name, and it shows
    // before Discover opens the session again.
    cy.get('[data-test-subj="breadcrumb last"]', { timeout: 20000 }).should('contain', reportName);
  }

  static exportToCsv() {
    cy.log('exportToCsv');

    if (kibanaVersion.gte('9.4.0')) {
      cy.getByDataTestSubj('app-menu-overflow-button').click();
      cy.getByDataTestSubj('exportTopNavButton').click();
      cy.getByDataTestSubj('exportMenuItem-CSV').click();
    } else if (kibanaVersion.is819OrFrom91()) {
      // Kibana 8.19 and 9.1 to 9.3 have their own export button in the top navigation.
      cy.get('[data-test-subj=exportTopNavButton]').click();
    } else {
      cy.get('[data-test-subj=shareTopNavButton]').click();
      if (kibanaVersion.gte('8.15.0')) {
        cy.get('[data-test-subj=export]').click();
      } else {
        cy.get('[data-test-subj=sharePanel-CSVReports]').click();
      }
    }

    cy.get('[data-test-subj=generateReportButton]').click();
    cy.contains(QUEUED_REPORT_TOAST, { timeout: 10000 }).should('exist');
    // Kibana closes the toast after 5 s. A Kibana race can show it again with no timer, and its own close
    // button then does nothing. A close of all toasts makes Kibana send its real list. Delete when Kibana
    // no longer gives an old toast list after a newer one.
    recurse(
      () => cy.get('body', { log: false }),
      $body => !$body.text().includes(QUEUED_REPORT_TOAST),
      { limit: 20, delay: 500, doNotFail: true, yield: 'value', log: false }
    ).then($body => {
      if ($body.text().includes(QUEUED_REPORT_TOAST)) {
        cy.get('[data-test-subj=toastCloseButton]').click({ multiple: true });
      }
    });
    cy.contains(QUEUED_REPORT_TOAST).should('not.exist');
  }

  // Kibana 9.4 and later always puts New and Open in the overflow popover of the top menu. Open is
  // allowed, so it proves that the popover holds the items.
  static verifyWriteControlsNotShown() {
    cy.log('Discover write controls not shown');
    if (kibanaVersion.gte('9.4.0')) {
      TopNav.verifyOverflowButtonExists();
    }
    TopNav.verifyControlsNotShown(
      'shareTopNavButton',
      ['discoverNewButton', 'discoverSaveButton', 'interactiveSaveMenuItem', 'discoverOptionsButton'],
      { overflowAnchorTestSubj: 'discoverOpenButton', inPage: ['discoverNewButton'] }
    );
  }

  static getHitCount(label: string) {
    return cy
      .get('body')
      .should($body => {
        Discover.readHitCount($body, label);
      })
      .then($body => Discover.readHitCount($body, label));
  }

  static verifyHitCountReducedFrom(count: number) {
    Discover.verifyHitCount('filtered hit count', filteredCount => {
      expect(filteredCount, 'filtered hit count').to.be.greaterThan(0);
      expect(filteredCount, 'filtered hit count').to.be.lessThan(count);
    });
  }

  static verifyHitCountIncreasedFrom(count: number) {
    Discover.verifyHitCount('hit count after filter removal', restoredCount => {
      expect(restoredCount, 'hit count after filter removal').to.be.greaterThan(count);
    });
  }

  private static verifyHitCount(label: string, check: (count: number) => void) {
    cy.get('body').should($body => check(Discover.readHitCount($body, label)));
  }

  private static readHitCount($body: JQuery<HTMLElement>, label: string) {
    const partialText = $body.find(HITS_PARTIAL).filter(':visible').text().trim();
    expect(partialText, `${label}: partial results`).to.equal('');
    const $hits = $body.find(HITS).filter(':visible');
    expect($hits, label).to.have.length(1);
    // The count can start with "≥" and has locale group separators, for example "≥ 4,675 results".
    const match = $hits.text().match(/^\s*(?:≥\s*)?(\d[\d,.\s]*)/);
    expect(match, `${label}: number in "${$hits.text()}"`).to.not.equal(null);
    return Number(match![1].replace(/\D/g, ''));
  }

  static openDataViewPage = () => {
    cy.log('open data view page');
    if (kibanaVersion.gte('8.1.0')) {
      KibanaNavigation.openPage('Stack Management');
      StackManagement.openPage('Data Views');
    } else {
      KibanaNavigation.openPage('Discover');
    }
  };

  static verifyIndexPatternSwitchLink = (indexPatternName: string) => {
    cy.log('verify Index Pattern Switch Link');
    if (kibanaVersion.gte('8.0.0')) {
      cy.get('[data-test-subj*=detail-link]').contains(indexPatternName);
    } else {
      cy.get('[data-test-subj=indexPattern-switch-link]').contains(indexPatternName);
    }
  };

  static verifyDocumentWithTodayRange = (row: number, indexPatternName: string) => {
    cy.log('verify Document with Today Range');

    Discover.selectTodayDataRange();

    Discover.verifyDocument(row, indexPatternName);
  };

  static verifyDocument = (row: number, indexPatternName: string) => {
    cy.log('verify Document');
    if (kibanaVersion.gte('8.0.0')) {
      cy.contains('[data-test-subj="discoverCellDescriptionList"]', indexPatternName).eq(row).should('be.visible');
    } else {
      cy.get('[data-test-subj="docTableExpandToggleColumn"]').eq(row).click();
      cy.contains('[data-test-subj="tableDocViewRow-_index"]', indexPatternName).should('exist');
    }
  };

  static selectTodayDataRange = () => {
    cy.log('Select Today Data Range');
    const searchUrl = kibanaVersion.gte('9.0.0') ? `/s/default/internal/search/ese**` : `/s/default/internal/bsearch**`;

    const search = interceptNext('search', { method: 'POST', url: searchUrl });

    if (kibanaVersion.gte('9.5.0')) {
      cy.getByDataTestSubj('dateRangePickerControlButton').click();
      cy.getByDataTestSubj('dateRangePickerPresetItem-Today').click();
    } else {
      cy.getByDataTestSubj('superDatePickerToggleQuickMenuButton').click();
      cy.getByDataTestSubj('superDatePickerCommonlyUsed_Today').click();
    }

    cy.wait(search);
  };

  static toastErrorNotVisible = (message: string) => {
    cy.log('Toast Error not Visible');

    cy.contains('[data-test-subj="globalToastList"]', message).should('not.exist');
  };

  static discoverSearchCompleted = () => {
    cy.log('Discover search completed');
    cy.get('[data-test-subj="searchSessionIndicator"][data-state="completed"]').should('be.visible');
  };

  static verifyIndexTitle = (indexPatternName: string) => {
    cy.log('Verify Index title');

    if (kibanaVersion.gte('9.2.0')) {
      cy.contains(IndexPattern.titleSelector(), indexPatternName).as('indexPatternTitle').scrollIntoView();
      cy.get('@indexPatternTitle').should('be.visible');
    } else {
      cy.contains(indexPatternName).should('be.visible');
    }
  };

  static openSaveSessionPanel = () => {
    cy.log('Open Save Session Panel');
    cy.get('button[aria-label="Search session complete"]').click();
  };

  static pressSaveSessionButton = () => {
    cy.log('Press Save Session Button');
    cy.getByDataTestSubj('searchSessionIndicatorSaveBtn').click();
    cy.getByDataTestSubj('searchSessionIndicatorSaveBtn').should('not.exist');
  };

  static pressManageSessionsButton = () => {
    cy.log('Press Manage Sessions Button');
    cy.getByDataTestSubj('searchSessionIndicatorViewSearchSessionsLink').click();
  };

  static verifyDiscoverFromSearchSessionCorrectlyRestored = () => {
    cy.log('Verify Discover from search session');

    if (kibanaVersion.gte('8.0.0')) {
      cy.contains(/You are viewing cached data from a specific time range/i).should('be.visible');
    } else {
      cy.getByDataTestSubj('searchSessionIndicator').should('be.visible');
    }
  };
}

const DATA_VIEW_NAME_INPUT = '[data-test-subj=createIndexPatternNameInput]';
const DATA_VIEW_TITLE_INPUT = '[data-test-subj=createIndexPatternTitleInput]'; // >= 8.4.0
const DATA_VIEW_SOURCES_STATUS = '[data-test-subj=createIndexPatternStatusMessage]';
const DATA_VIEW_TIMESTAMP_FIELD = '[data-test-subj=timestampField]';
const ALL_SOURCES_LOADED = 'Your index pattern can match';
const TIMESTAMP_PROMPT = 'Select a timestamp field for use with the global time filter.';

/**
 * Types the index pattern into the data view flyout and selects @timestamp (Kibana >= 8.0).
 *
 * The Data views page renders again when one of its loads ends late (Kibana 8.19 to 9.5: the ES|QL
 * check of the page). Each render mounts a new flyout, because the flyout makes a new context provider
 * on every render (RORDEV-2319). The new flyout drops what was typed and loads all sources again. A
 * title typed before that load ends gets checked against no sources, and the form keeps that error. So
 * each check looks at the form as it is now: it types only into an empty form that shows all sources,
 * and selects the timestamp field only when the form asks for it.
 */
const fillDataViewForm = (indexPatternName: string) => {
  const titleInput = kibanaVersion.gte('8.4.0') ? DATA_VIEW_TITLE_INPUT : DATA_VIEW_NAME_INPUT;
  recurse(
    () =>
      cy.get('body', { log: false }).then($body => {
        const $title = $body.find(titleInput);
        if ($title.length === 0) {
          return false;
        }
        // Kibana adds a * to the index pattern as you type.
        const title = String($title.val()).replace(/\*$/, '');
        if (title !== indexPatternName) {
          if (title) {
            cy.get(titleInput).clear();
          } else if ($body.find(DATA_VIEW_SOURCES_STATUS).text().includes(ALL_SOURCES_LOADED)) {
            cy.get(DATA_VIEW_NAME_INPUT).clear().type(indexPatternName);
            if (titleInput !== DATA_VIEW_NAME_INPUT) {
              cy.get(titleInput).type(indexPatternName);
            }
          }
          return false;
        }
        if (!$body.text().includes(TIMESTAMP_PROMPT)) {
          return false;
        }
        if ($body.find(DATA_VIEW_TIMESTAMP_FIELD).text().includes('@timestamp')) {
          return true;
        }
        cy.get(DATA_VIEW_TIMESTAMP_FIELD).click();
        cy.contains('[role="option"]', '@timestamp').click();
        return false;
      }),
    Boolean,
    { delay: 500, timeout: 60000, limit: 120, log: false, error: 'The data view form did not keep the title' }
  );
};

const createKibanaIndexPattern = (indexPatternName: string) => {
  const createIdentityForKibanaBefore7_15_1 = () => {
    cy.contains('Create index pattern').click();
    cy.get('[data-test-subj=createIndexPatternNameInput]').type(indexPatternName);
    cy.contains('Next step').click();
    cy.get('[data-test-subj=createIndexPatternTimeFieldSelect]').select('@timestamp');
    const indexPattern = interceptNext('indexPattern', { url: '/s/default/api/saved_objects/index-pattern' });
    cy.get('[data-test-subj=createIndexPatternButton]').should('not.be.disabled').click();
    cy.wait(indexPattern);
  };

  const createIdentityForKibanaForAndAbove7_15_1 = () => {
    cy.get('[data-test-subj=emptyIndexPatternPrompt]').contains('Create index pattern').click();
    cy.get('[data-test-subj=createIndexPatternNameInput]').type(indexPatternName);
    cy.contains('Select a timestamp field for use with the global time filter.');
    cy.get('[data-test-subj=timestampField]').click();
    cy.contains('[role="option"]', '@timestamp').click();
    const indexPattern = interceptNext('indexPattern', { url: '/s/default/api/saved_objects/index-pattern' });
    cy.get('[data-test-subj=saveIndexPatternButton]').should('not.be.disabled').click();
    cy.wait(indexPattern);
  };

  const createIdentityForKibanaForAndAbove8_0_0 = () => {
    const createDataViewPossibleSelectors = [
      '[data-test-subj=emptyIndexPatternPrompt]', // >= 8.0.x
      '[data-test-subj=createDataViewButtonFlyout]', // >= 8.2.x
      '[data-test-subj=createDataViewButton]' // >= 8.4.x
    ];
    cy.get(createDataViewPossibleSelectors.join(','))
      .contains(/create.*data.*view/i, { matchCase: false })
      .click();
    fillDataViewForm(indexPatternName);

    const indexPattern = kibanaVersion.gte('8.9.0')
      ? interceptNext('indexPattern', { url: '/s/default/api/kibana/management/saved_objects/**' })
      : interceptNext('indexPattern', { url: '/s/default/api/saved_objects/**' });
    // Kibana 9.6 and later save the data view through content management.
    const dataViewSave = kibanaVersion.gte('9.6.0')
      ? interceptNext('dataViewSave', { method: 'POST', url: '**/api/content_management/rpc/create' })
      : undefined;

    // The title check runs async, and the form saves nothing while it runs. Kibana 8.15 and later
    // mark it with data-is-validating, as Kibana's own tests wait for it.
    cy.get('[data-test-subj=createIndexPatternTitleInput]').should($input => {
      expect($input.attr('data-is-validating') ?? '0', 'title validation').to.equal('0');
    });
    cy.get('[data-test-subj=saveIndexPatternButton]').should('not.be.disabled').click();

    if (dataViewSave) {
      cy.wait(dataViewSave, { responseTimeout: 60000 }).its('response.statusCode').should('eq', 200);
    }
    cy.get('[data-test-subj=saveIndexPatternButton]').should('not.exist');
    // Kibana sends this request only after the save, and a slow save delays it.
    cy.wait(indexPattern, { requestTimeout: 30000 });
  };

  if (kibanaVersion.gte('8.0.0')) {
    return createIdentityForKibanaForAndAbove8_0_0();
  }

  if (kibanaVersion.gte('7.15.1')) {
    return createIdentityForKibanaForAndAbove7_15_1();
  }

  return createIdentityForKibanaBefore7_15_1();
};
