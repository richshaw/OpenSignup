import Link from 'next/link';
import { EMBED_START_HEIGHT } from '@/lib/embed-code';
import { helpPathIn } from '@/lib/seo';
import { INSTANCE_NAME } from '@/lib/site-config';
import { Bullets, HelpSection, Note, Screenshot, Step, Steps, Ui } from '../components';
import { UI } from './put-a-signup-on-your-website.ui';

export { UI };

/** A link to another help article, which is in English like this one. */
function ArticleLink({ slug, children }: { slug: string; children: React.ReactNode }) {
  return (
    <Link href={helpPathIn('en', slug)} className="text-brand underline">
      {children}
    </Link>
  );
}

export function PutASignupOnYourWebsite() {
  return (
    <>
      <p>
        By the end, people can reach your signup from your own website. You can link to it, show its
        slots on one of your website&apos;s pages, or post a short message about it.
      </p>
      <p>
        Your signup needs to be open. If it&apos;s still a draft,{' '}
        <ArticleLink slug="create-and-publish-a-signup">publish it</ArticleLink> first. If it&apos;s
        closed, <ArticleLink slug="close-or-reopen-a-signup">reopen it</ArticleLink>.
      </p>

      <HelpSection title="Open the share panel">
        <Steps>
          <Step>
            <p>
              <a href="/login" className="text-brand underline">
                Sign in
              </a>{' '}
              to {INSTANCE_NAME}.
            </p>
          </Step>
          <Step>
            <p>
              On <Ui>{UI.yourSignups}</Ui>, choose your signup.
            </p>
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.share}</Ui>. It&apos;s at the top of the page, or at the bottom of the
              screen on a phone. A panel opens, headed <Ui>{UI.shareTheLink}</Ui>.
            </p>
          </Step>
        </Steps>
      </HelpSection>

      <HelpSection title="Link to your signup">
        <p>Any website that lets you add a link can do this.</p>
        <Steps>
          <Step>
            <p>
              In the panel, choose <Ui>{UI.copyLink}</Ui>.
            </p>
          </Step>
          <Step>
            <p>On your website, add a button or a link.</p>
          </Step>
          <Step>
            <p>
              Where your website asks for the address it goes to, paste your signup&apos;s link.
            </p>
          </Step>
        </Steps>
      </HelpSection>

      <HelpSection title="Show the slots on your website">
        <p>
          Your website can show your signup&apos;s slots, the things people can choose. A slot with
          more than one spot shows how many are left. People choose <Ui>{UI.signUp}</Ui> on a slot,
          and your signup&apos;s own page opens in a new tab, ready for them to sign up.
        </p>
        <Note>
          <p>
            If {INSTANCE_NAME} doesn&apos;t offer this, the panel has no <Ui>{UI.putOnWebsite}</Ui>.
            Link to your signup instead.
          </p>
        </Note>
        <p>
          The steps after the first happen on your own website. Each website builder names things
          its own way, so look for the nearest match. If someone else runs your website, send them
          the code.
        </p>
        <Steps>
          <Step>
            <p>
              At the end of the panel, under <Ui>{UI.putOnWebsite}</Ui>, choose{' '}
              <Ui>{UI.copyCode}</Ui>. On a phone, scroll down to it.
            </p>
            <Screenshot
              src="/help/put-a-signup-on-your-website/website-code.png"
              alt="The end of the share panel: Put it on your website, the code in a box, and Copy code."
              width={414}
              height={216}
            />
          </Step>
          <Step>
            <p>On your website, open the page where you want the slots.</p>
          </Step>
          <Step>
            <p>Add a part you can paste code into. It may be called Code, HTML or Embed.</p>
          </Step>
          <Step>
            <p>Paste the code into it.</p>
          </Step>
          <Step>
            <p>
              When you save the page, anyone who visits it can see your slots and sign up. Save it
              the way you usually change your website.
            </p>
          </Step>
          <Step>
            <p>Go to the page as a visitor would, and check the slots are there.</p>
            <Screenshot
              src="/help/put-a-signup-on-your-website/on-a-website.png"
              alt="A page of a website showing a signup's title and its slot, with 2 left and Sign up."
              width={600}
              height={384}
            />
          </Step>
        </Steps>
        <p>
          The code gives the slots a space {EMBED_START_HEIGHT} pixels tall. If people have to
          scroll inside it to see every slot, change the {EMBED_START_HEIGHT} in the code to a
          bigger number. If there&apos;s a gap under the slots, change it to a smaller one.
        </p>
      </HelpSection>

      <HelpSection title="Post a short message">
        <p>
          The panel has a message about your signup, with its link. You can change the message
          before you copy it.
        </p>
        <Steps>
          <Step>
            <p>
              Choose <Ui>{UI.copyMessage}</Ui>. On most phones, choose <Ui>{UI.shareOnPhone}</Ui> at
              the top of the panel instead. It opens your phone&apos;s share menu, with the message
              and the link.
            </p>
          </Step>
          <Step>
            <p>Paste the message into a post or a newsletter on your website.</p>
          </Step>
        </Steps>
        <Note>
          <p>
            If the message gives a number of spots, that number won&apos;t change as people sign up.
            To show how many are left now, show the slots instead.
          </p>
        </Note>
      </HelpSection>

      <HelpSection title="If the slots don't show">
        <Bullets>
          <li>
            If your website asks for an address instead of code, look for a choice to paste code.
            Your signup&apos;s link alone can&apos;t show the slots.
          </li>
          <li>
            Some website plans don&apos;t allow code like this. If nothing shows, ask whoever runs
            your website, or link to your signup instead.
          </li>
        </Bullets>
      </HelpSection>

      <HelpSection title="What happens next">
        <Bullets>
          <li>
            People who sign up from your website take a spot on your signup, the same as people who
            use the link.
          </li>
          <li>
            Each time someone opens that page of your website, the slots are up to date. They
            don&apos;t show who signed up.
          </li>
          <li>
            If you close your signup, your website shows that it&apos;s closed, and nobody new can
            sign up. If you delete it, your website shows a message instead of the slots.
          </li>
        </Bullets>
      </HelpSection>
    </>
  );
}
