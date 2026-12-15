export class KibanaToast {
  // Kibana shows a toast only when its event comes in time, so this method does not wait for one.
  // It closes the toasts on the page now. It does not check that no toast is left, because a new
  // toast can come in at any time.
  public static closeToastMessages() {
    cy.log('Close toast messages');
    cy.get('body').then($body => {
      $body.find('[data-test-subj=toastCloseButton]').each((_, button) => button.click());
    });
  }
}
