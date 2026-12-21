import * as semver from 'semver';

let kibanaVersionUnderTest: string | undefined;

// run-tests.sh passes the version with --env kibanaVersion.
export const getKibanaVersion = (): string => {
  if (!kibanaVersionUnderTest) {
    const value: string = Cypress.env('kibanaVersion');
    if (!semver.valid(value)) {
      throw new Error(`Cypress env kibanaVersion is not a version: "${value}". Pass --env kibanaVersion=<version>.`);
    }
    kibanaVersionUnderTest = value;
  }
  return kibanaVersionUnderTest;
};

export const kibanaVersion = {
  gte: (version: string) => semver.gte(getKibanaVersion(), version),
  lt: (version: string) => semver.lt(getKibanaVersion(), version),
  lte: (version: string) => semver.lte(getKibanaVersion(), version),
  satisfies: (range: string) => semver.satisfies(getKibanaVersion(), range),
  // Kibana 8.19 has some changes of 9.1 that 9.0 does not have. Each caller names the change it checks.
  is819OrFrom91: () => semver.satisfies(getKibanaVersion(), '>=8.19.0 <9.0.0 || >=9.1.0')
};

export function requiredBaseUrl(): string {
  const baseUrl = Cypress.config('baseUrl');
  if (!baseUrl) throw new Error('Cypress baseUrl is not configured');
  return baseUrl;
}

// Pastes the text into the element: one paste event, with no key events.
export function pasteText(element: HTMLElement, text: string) {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
}

// Leaves the Kibana page. Cypress then waits for no request of that page.
export const stopApp = () =>
  cy.window({ log: false }).then(win => {
    win.location.href = 'about:blank';
  });

type TrackedRequest = { name: string; sentAt: number };

// Kibana completes a request also when the browser aborts it, and Cypress gives no signal for the abort.
// So the wait cannot end at the abort: it gives each unanswered request this long from when it was sent.
// A normal answer takes about 1 s, so 10 s is a wide margin. It also bounds the wait for a request that never answers.
const KIBANA_MAX_ANSWER_MS = 10000;

// Cypress clears aliases at the start of each test, so a test never sees the requests of the test before it.
const REQUESTS_ALIAS = 'kibanaRequests';

const BLOCK_COOKIE = 'e2e-block-kibana-requests';
const blockCookieOptions = () => ({ domain: new URL(requiredBaseUrl()).hostname, log: false });

// The proxy matches a route without the test code, so a flag in the test cannot switch a route off.
// The route matches only requests with the block cookie, so after the cookie is cleared it intercepts no request.
const startBlockingKibanaRequests = () => {
  cy.intercept(
    {
      url: `${requiredBaseUrl()}/**`,
      headers: { cookie: new RegExp(`(^|;\\s*)${BLOCK_COOKIE}=1(;|$)`) }
    },
    { forceNetworkError: true }
  );
  cy.setCookie(BLOCK_COOKIE, '1', blockCookieOptions());
};

const stopBlockingKibanaRequests = () => cy.clearCookie(BLOCK_COOKIE, blockCookieOptions());

const kibanaUrlWithoutBundles = () => new RegExp(`^${Cypress._.escapeRegExp(requiredBaseUrl())}/(?![^?]*/bundles/)`);

// Kibana 9.6 loads about 400 bundle files per page, and each intercepted file makes the page load slower.
// With skipBundles, a bundle request can still write the session after the cleanup: only for specs that accept this.
export const trackKibanaRequests = ({ skipBundles = false } = {}) => {
  const requests = new Set<TrackedRequest>();
  cy.wrap(requests, { log: false }).as(REQUESTS_ALIAS);
  cy.window({ log: false }).then(win => {
    if (win.location.href !== 'about:blank') {
      throw new Error(`trackKibanaRequests() sees no request of the loaded page ${win.location.href}.`);
    }
  });
  cy.intercept({ url: skipBundles ? kibanaUrlWithoutBundles() : `${requiredBaseUrl()}/**` }, req => {
    const request = { name: `${req.method} ${req.url}`, sentAt: Date.now() };
    requests.add(request);
    req.on('response', () => {
      requests.delete(request);
    });
  });
};

const PAGE_BLOCK_COOKIE = 'e2e-block-page-requests';

// Blocks the new requests of the open page, except the allowed ones, and waits for the answers to the earlier
// tracked requests. With skipBundles, it does not wait for the bundle requests sent before the block.
// Only requests with the cookie match the route. So after unblockPageRequests() it does not slow down the next pages.
export const blockPageRequestsExcept = (isAllowed: (req: { method: string; url: string }) => boolean) => {
  cy.intercept(
    { url: `${requiredBaseUrl()}/**`, headers: { cookie: new RegExp(`\\b${PAGE_BLOCK_COOKIE}=1\\b`) } },
    req => {
      if (!isAllowed(req)) req.destroy();
    }
  );
  cy.setCookie(PAGE_BLOCK_COOKIE, '1', { log: false });
  cy.get<Set<TrackedRequest>>(`@${REQUESTS_ALIAS}`, { log: false, timeout: KIBANA_MAX_ANSWER_MS + 1000 }).should(
    requests => {
      const unanswered = [...requests].filter(({ sentAt }) => Date.now() - sentAt < KIBANA_MAX_ANSWER_MS);
      expect(
        unanswered.map(({ name }) => name),
        'requests that Kibana can still complete'
      ).to.deep.equal([]);
    }
  );
};

export const unblockPageRequests = () => cy.clearCookie(PAGE_BLOCK_COOKIE, { log: false });

// The block lasts to the end of the test, or with keepBlocking false to the end of afterStop.
export const stopAppAfterKibanaAnswers = (afterStop: () => void, { keepBlocking = true } = {}) => {
  const namesOf = (tracked: TrackedRequest[]) => tracked.map(request => request.name);
  const isSettled = (request: TrackedRequest) => Date.now() - request.sentAt >= KIBANA_MAX_ANSWER_MS;

  cy.get<Set<TrackedRequest>>(`@${REQUESTS_ALIAS}`, { log: false }).then(requests => {
    startBlockingKibanaRequests();
    cy.wrap(null, { log: false, timeout: KIBANA_MAX_ANSWER_MS + 1000 }).should(() =>
      expect(
        namesOf([...requests].filter(request => !isSettled(request))),
        'requests of the test that Kibana can still complete'
      ).to.deep.equal([])
    );
    cy.then(() => {
      if (requests.size > 0) {
        cy.log(`No answer from Kibana, or the browser aborted: ${namesOf([...requests]).join(', ')}`);
      }
    });
    stopApp();
    afterStop();
    if (!keepBlocking) {
      stopBlockingKibanaRequests();
    }
  });
};
