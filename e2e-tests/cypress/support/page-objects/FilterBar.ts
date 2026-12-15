const HITS_SELECTOR = '[data-test-subj="discoverQueryHits"], [data-test-subj="unifiedHistogramQueryHits"]';

export class FilterBar {
  static addIsFilter(field: string, value: string) {
    cy.log(`Add filter ${field}: ${value}`);
    cy.getByDataTestSubj('addFilter').should('be.visible').click();

    // The keyboard selects the options. On 7.17 the option list renders again while Cypress scrolls to an
    // option, and the click loses the element. The check on the filter text below proves the selection.
    cy.get('[data-test-subj="filterFieldSuggestionList"] [data-test-subj="comboBoxSearchInput"]')
      .should('be.visible')
      .type(`${field}{downArrow}{enter}`);
    // "is" is the first operator in the list.
    cy.get('[data-test-subj="filterOperatorList"] [data-test-subj="comboBoxSearchInput"]').type('is{downArrow}{enter}');

    cy.get('[data-test-subj="filterParams"] input').first().type(`${value}{enter}`);
    cy.getByDataTestSubj('saveFilter').should('be.enabled').click();

    FilterBar.appliedFilters()
      .should('have.length', 1)
      .and('be.visible')
      .and('contain.text', `${field}: ${value}`)
      .and('not.contain.text', 'NOT');
  }

  static removeSingleFilter() {
    cy.log('Remove filter with the × on the filter badge');
    // The × has no data-test-subj. It is a sibling of the filter badge button, inside `.globalFilterItem`.
    // On a dashboard (seen on 9.4) the filter bar renders again and again while the panels search, so the ×
    // never stays in the DOM long enough for the actionability checks of a plain click. A forced click skips
    // them, and the next line proves the click removed the filter.
    FilterBar.appliedFilters().find('[aria-label^="Delete"]').should('be.visible').click({ force: true });
    FilterBar.appliedFilters().should('not.exist');
  }

  static getHitCount() {
    return cy
      .get(HITS_SELECTOR)
      .first()
      .should('be.visible')
      .invoke('text')
      .then(text => FilterBar.parseCount(text));
  }

  static verifyHitCountReducedFrom(count: number) {
    cy.get(HITS_SELECTOR)
      .first()
      .should($hits => {
        const filteredCount = FilterBar.parseCount($hits.text());
        expect(filteredCount).to.be.greaterThan(0);
        expect(filteredCount).to.be.lessThan(count);
      });
  }

  // The time range ends at "now", and the eCommerce sample data has documents dated after the install time.
  // New documents enter the range while the test runs, so the count can only grow, never return exactly.
  static verifyHitCountAtLeast(count: number) {
    cy.get(HITS_SELECTOR)
      .first()
      .should($hits => expect(FilterBar.parseCount($hits.text())).to.be.at.least(count));
  }

  private static appliedFilters() {
    return cy.get('.globalFilterItem');
  }

  private static parseCount(text: string) {
    return Number(text.replace(/\D/g, ''));
  }
}
