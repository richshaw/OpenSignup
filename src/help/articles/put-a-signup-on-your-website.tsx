import { INSTANCE_NAME } from '@/lib/site-config';
import { Note, Step, Steps, Ui } from '../components';
import { UI } from './put-a-signup-on-your-website.ui';

export { UI };

export function PutASignupOnYourWebsite() {
  return (
    <>
      <p>
        After these steps, people can reach your signup from your website. They follow a link,
        sign up on the sheet itself, or get a short message.
      </p>
      <p>
        The signup needs to be published first. If it is still a draft, follow{' '}
        <a href="/help/create-and-publish-a-signup" className="text-brand underline">
          Create and publish your first signup
        </a>
        .
      </p>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Open the share panel</h2>
        <Steps>
          <Step>
            <p>
              <a href="/login" className="text-brand underline">
                Sign in
              </a>{' '}
              to {INSTANCE_NAME}, then on <Ui>{UI.yourSignups}</Ui> choose the signup.
            </p>
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.share}</Ui> to open the panel.
            </p>
          </Step>
        </Steps>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Link to the signup</h2>
        <Steps>
          <Step>
            <p>
              Choose <Ui>{UI.copyLink}</Ui>, then paste the link into a button or a link on your
              website.
            </p>
          </Step>
          <Step>
            <p>
              Or, next to <Ui>{UI.publicLink}</Ui>, choose the copy button.
            </p>
          </Step>
        </Steps>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Show the sign-up sheet itself</h2>
        <Steps>
          <Step>
            <p>
              Under <Ui>{UI.putItOnYourWebsite}</Ui>, choose <Ui>{UI.copyCode}</Ui>.
            </p>
          </Step>
          <Step>
            <p>Paste the code into your site&apos;s HTML or code block.</p>
            <Note>
              <p>People sign up on the sheet without leaving your website.</p>
            </Note>
          </Step>
        </Steps>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Send a short message</h2>
        <Steps>
          <Step>
            <p>
              Choose <Ui>{UI.copyMessage}</Ui>, then paste the message where people will read it.
            </p>
            <Note>
              <p>The numbers in the message are fixed when you copy it.</p>
              <p>If a slot fills after that, copy the message again.</p>
            </Note>
          </Step>
          <Step>
            <p>
              On most phones, <Ui>{UI.shareOnPhone}</Ui> is there instead. It opens your phone&apos;s
              share menu, with the message and the link.
            </p>
          </Step>
        </Steps>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">What doesn&apos;t work</h2>
        <ul className="list-disc space-y-2 pl-6">
          <li>
            <p>
              A site builder&apos;s &ldquo;embed&rdquo; block, given a plain link, shows the link, not the sheet.
              Paste the code instead.
            </p>
          </li>
          <li>
            <p>
              Some site plans strip iframe code. If the sheet does not show, check your site&apos;s
              plan.
            </p>
          </li>
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">What happens next</h2>
        <p>
          People who sign up on your website take a slot on the signup. Their names show on the
          signup page.
        </p>
      </section>
    </>
  );
}
