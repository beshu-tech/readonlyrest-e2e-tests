import { kibanaVersion } from '../helpers';
import { isHiddenByCss, shouldNotBeShown } from '../helpers/hiddenByCss';
import { SavedObjectsListTable } from './SavedObjectsListTable';
import { TopNav } from './TopNav';

const DELETE_BUTTON = '[data-test-subj="deleteIndexPatternButton"]';
const OVERFLOW_BUTTON = '[data-test-subj="app-menu-overflow-button"]';

export class IndexPattern {
  static openItem(number: number) {
    cy.log('Open index pattern item');
    SavedObjectsListTable.openItem(number);
  }

  // The title proves that the header with the delete control is rendered. Kibana 9.4 and 9.5 put
  // the delete action in the "More actions" menu of the header.
  static deleteIndexPatternButtonHidden() {
    cy.log('Delete Index pattern button hidden');
    if (kibanaVersion.gte('9.6.0')) {
      IndexPattern.deleteActionNotInAppMenu();
      return;
    }
    cy.get(IndexPattern.titleSelector()).should('be.visible');
    shouldNotBeShown(DELETE_BUTTON);
    if (kibanaVersion.gte('9.4.0')) {
      shouldNotBeShown('[data-test-subj="moreActionsButton"]');
    }
  }

  // Kibana 9.6 puts the delete action in the overflow popover of the app menu. When ROR hides the
  // overflow button, the popover cannot open, so a click on it is not possible and not necessary.
  private static deleteActionNotInAppMenu() {
    cy.get(IndexPattern.titleSelector()).should('be.visible');
    cy.get('body').then($body => {
      const $overflowButton = $body.find(OVERFLOW_BUTTON);
      if ($overflowButton.length > 0 && !isHiddenByCss($overflowButton)) {
        TopNav.verifyControlsNotShown('appHeaderTitle', ['deleteIndexPatternButton']);
      } else {
        shouldNotBeShown(DELETE_BUTTON);
      }
    });
  }

  static readonly titleSelector = () =>
    kibanaVersion.gte('9.6.0') ? '[data-test-subj="appHeaderTitle"]' : '[data-test-subj="indexPatternTitle"]';

  // The table proves that the list page is rendered. Kibana 8.0 renames index patterns to data views.
  static verifyCreateButtonNotShown() {
    cy.log('Create index pattern button hidden');
    cy.getByDataTestSubj('indexPatternTable').should('be.visible');
    if (kibanaVersion.gte('8.0.0')) {
      shouldNotBeShown('[data-test-subj="createDataViewButton"]');
    } else {
      shouldNotBeShown('[data-test-subj="createIndexPatternButton"]');
    }
  }

  static addIndexButtonHidden() {
    cy.log('Add index button hidden');
    if (kibanaVersion.gte('7.17.15')) {
      cy.get('[data-test-subj=addField]').should('not.exist');
    } else {
      cy.get('[data-test-subj=addField]').should('not.be.visible');
    }
  }

  static rowEditItemButtonsHidden() {
    cy.log('Row edit item buttons hidden');
    cy.findAllByRole('button', {
      name: /edit/i
    }).should('have.length', 0);
  }
}
