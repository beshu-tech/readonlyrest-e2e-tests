import { requiredBaseUrl, stopApp } from '../helpers';
import { isHiddenByCss } from '../helpers/hiddenByCss';
import { TENANCY_QUERY_STRING_KEY } from '../types';
import { Tenancy } from './Tenancy';

const PROMPT = '.euiEmptyPrompt';
const TIMEOUT = { timeout: 60000 };

export type PromptPage = Readonly<{ path: string; hash?: string; message: RegExp }>;

const isShown = (element: HTMLElement) => !isHiddenByCss(Cypress.$(element));

const labelOf = (element: HTMLElement) => (element.textContent?.trim() || element.getAttribute('aria-label')) ?? '';

const isExternalLink = (element: HTMLElement) =>
  element.tagName === 'A' &&
  /^https?:/.test((element as HTMLAnchorElement).href) &&
  (element as HTMLAnchorElement).origin !== new URL(requiredBaseUrl()).origin;

const describeAction = (path: string, element: HTMLElement) =>
  `${path}: "${labelOf(element)}" (data-test-subj="${element.dataset.testSubj ?? ''}", href="${(
    element.getAttribute('href') ?? ''
  ).replace(/tenancy=[^&#]*/, 'tenancy=...')}")`;

const shownWithText = ($scope: JQuery<HTMLElement>, text: RegExp) =>
  $scope.find(':not(script, style)').filter((_, element) => {
    const isDeepest = !Array.from(element.children).some(child => text.test(child.textContent ?? ''));
    return isDeepest && text.test(element.textContent ?? '') && isShown(element);
  });

export class RoMessages {
  static visitApp(path: string, hash = '') {
    Tenancy.getTenancyFromUrl().then(tenancy => RoMessages.visitAppInTenancy(tenancy, path, hash));
  }

  private static visitAppInTenancy(tenancy: string | null, path: string, hash = '') {
    stopApp();
    cy.visit(`/s/default/app/${path}?${TENANCY_QUERY_STRING_KEY}=${tenancy}${hash}`);
  }

  // The sections of a page load one after the other. A network idle wait is no help here: each one adds
  // an intercept for all requests, and the Kibana bundles then load too slowly.
  private static waitForStablePrompts() {
    let content = '';
    let changedAt = Date.now();
    cy.get('body', TIMEOUT).should($body => {
      const current = $body.find(PROMPT).text();
      if (current !== content) {
        content = current;
        changedAt = Date.now();
      }
      expect(Date.now() - changedAt, 'time without a change in the prompts').to.be.at.least(2000);
    });
  }

  private static waitForRoCss() {
    cy.get('body', TIMEOUT).should('have.class', 'ror-ro');
  }

  // ROR adds the class after the Kibana loader goes. Before that, its ro CSS hides nothing.
  static openAsRo(path: string, hash = '') {
    RoMessages.visitApp(path, hash);
    RoMessages.waitForRoCss();
  }

  static verifyMessageShown(text: RegExp, scope = 'body') {
    cy.get(scope, TIMEOUT).should($scope => {
      expect(shownWithText($scope, text).length, `shown elements with ${text}`).to.be.greaterThan(0);
    });
  }

  static verifyPromptAction(message: RegExp, action: string, shown: boolean) {
    cy.get('body', TIMEOUT).should($body => {
      const $prompt = shownWithText($body, message).first().closest(PROMPT);
      expect($prompt.length, `shown prompt with ${message}`).to.equal(1);
      const $shownActions = $prompt
        .find('button, a')
        .filter((_, element) => element.textContent?.trim() === action && isShown(element));
      expect($shownActions.length > 0, `"${action}" shown in the prompt`).to.equal(shown);
    });
  }

  // Each visible action must be known. So a new write action, or one with a changed attribute, fails the
  // test. All pages go into one error.
  static verifyOnlyAllowedActionsInPrompts(pages: readonly PromptPage[], allowed: readonly RegExp[]) {
    const unknownActions: string[] = [];
    // Some applications remove the tenancy from the URL, so it is read only once.
    Tenancy.getTenancyFromUrl().then(tenancy => {
      pages.forEach(({ path, hash, message }) => {
        RoMessages.visitAppInTenancy(tenancy, path, hash);
        RoMessages.waitForRoCss();
        RoMessages.verifyMessageShown(message, PROMPT);
        RoMessages.waitForStablePrompts();
        cy.get(PROMPT).then($prompts => {
          $prompts.find('button, a').each((_, element) => {
            if (isShown(element) && !isExternalLink(element) && !allowed.some(text => text.test(labelOf(element)))) {
              unknownActions.push(describeAction(path, element));
            }
          });
        });
      });
    });
    cy.then(() => {
      expect(unknownActions.join('\n'), 'actions in prompts that are visible for ro and not allowed').to.equal('');
    });
  }
}
