import { languageName, SHIPPED } from '@/i18n/config';
import { DRAFT_NUDGE_DELAY_HOURS } from '@/lib/draft-nudge';
import { SLOT_CHANGE_DELAY, UNSEEN_EMAIL_AFTER } from '@/lib/lifetimes';
import { REMINDER_CUTOFF_HOURS } from '@/lib/reminder-eligibility';
import { INSTANCE_NAME } from '@/lib/site-config';
import { REMINDER_LEAD_WORDS } from '@/lib/reminder-lead';
import { Note, Screenshot, Step, Steps, Ui } from '../components';
import { UI } from './create-and-publish-a-signup.ui';

export { UI };

// A sign-up made closer to its slot than this gets no reminder (src/jobs/reminders.ts).
const CUTOFF = `${REMINDER_CUTOFF_HOURS} hours`;

// When the email about a draft nobody published goes out (src/jobs/draft-nudges.ts).
const NUDGE = DRAFT_NUDGE_DELAY_HOURS === 1 ? 'an hour' : `${DRAFT_NUDGE_DELAY_HOURS} hours`;

// A language besides English that signups can be in, to show how the choice
// names each one: in its own words, as Svenska for Swedish.
const OTHER_LANGUAGE = SHIPPED.participant.find((locale) => locale !== 'en');

export function CreateAndPublishASignup() {
  return (
    <>
      <p>
        A signup is a page where people choose something to do or bring. Each thing they can choose
        is a slot. By the end, your signup will be open for people to sign up, and you&apos;ll have
        a link to send them.
      </p>
      <p>People who sign up don&apos;t need an account. All they need is the link.</p>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Create the signup</h2>
        <Steps>
          <Step>
            <p>
              <a href="/login" className="text-brand underline">
                Sign in
              </a>{' '}
              to {INSTANCE_NAME}. The first time you sign in, this creates your account.
            </p>
          </Step>
          <Step>
            <p>
              On the <Ui>{UI.yourSignups}</Ui> page, choose <Ui>{UI.newSignup}</Ui> at the top.
            </p>
            <Note>
              <p>
                Some sites can fill in a signup for you. If you see <Ui>{UI.composeHeading}</Ui>,
                say what people sign up for, when, and how many of each. Then choose{' '}
                <Ui>{UI.draftCompose}</Ui>, and check every slot before you publish.
              </p>
              <p>
                If you see <Ui>{UI.questionsHeading}</Ui>, your site is asking a few questions
                before it fills in your signup. Pick what fits, remove what doesn&apos;t and add
                your own. Then choose <Ui>{UI.draftCompose}</Ui>. Anything you skip becomes a
                placeholder you can fill in later.
              </p>
              <p>
                To follow the steps here instead, choose <Ui>{UI.skipCompose}</Ui>. Anything
                you&apos;ve already typed comes with you.
              </p>
            </Note>
          </Step>
          <Step>
            <p>
              Type a name in <Ui>{UI.title}</Ui>, like &ldquo;Snack duty &mdash; Spring
              season&rdquo;. You can add a few lines about it in <Ui>{UI.description}</Ui>.
            </p>
            <Screenshot
              src="/help/create-and-publish-a-signup/new-signup.png"
              alt="The New signup page, with Snack duty — Spring season typed in as the title."
              width={576}
              height={356}
            />
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.createSignup}</Ui>. Your signup is saved as a draft. Under its title,
              it says <Ui>{UI.draftOnly}</Ui> It also says <Ui>{UI.draftHowPeopleSignUp}</Ui>{' '}
              There&apos;s no link to send yet.
            </p>
          </Step>
        </Steps>
        <p>
          If you fill in a slot but don&apos;t publish your draft, you get one email about it{' '}
          {NUDGE} after you created it. It links back to the draft, and has a link to stop these
          emails. You don&apos;t get one for a draft an AI assistant made for you, or for a copy of
          another signup. Your site can also turn these emails off for everyone.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Add slots</h2>
        <p>
          A slot is one thing people can sign up for, like snacks for one game. Each slot has one or
          more spots. A person can take one spot or several. A new signup starts with one empty
          slot.
        </p>
        <Steps>
          <Step>
            <p>
              Choose the slot marked <Ui>{UI.emptySlot}</Ui> to open it.
            </p>
          </Step>
          <Step>
            <p>
              In <Ui>{UI.what}</Ui>, type what the slot is for, like &ldquo;Fruit and water&rdquo;.
            </p>
          </Step>
          <Step>
            <p>
              Set the <Ui>{UI.date}</Ui>.
            </p>
          </Step>
          <Step>
            <p>
              In <Ui>{UI.spots}</Ui>, type how many spots this slot has. If two families bring
              snacks to each game, type 2. Leave it blank for no limit.
            </p>
            <Screenshot
              src="/help/create-and-publish-a-signup/slot.png"
              alt="A slot being edited, with What set to Fruit and water, a date set, and Spots set to 2."
              width={520}
              height={182}
            />
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.done}</Ui> to close the slot. Your changes save as you go.
            </p>
          </Step>
          <Step>
            <p>
              For the next slot, choose <Ui>{UI.addSlot}</Ui>. The new slot opens, ready for you to
              fill in the same way.
            </p>
          </Step>
          <Step>
            <p>
              To copy a slot, open it and choose <Ui>{UI.duplicate}</Ui>. The copy opens below it,
              ready for you to change its date.
            </p>
          </Step>
        </Steps>
        <p>
          People see your slots in the order you put them in. To change it, open a slot and choose{' '}
          <Ui>{UI.moveUp}</Ui> or <Ui>{UI.moveDown}</Ui>. On a phone, they&apos;re the up and down
          arrows. You can also drag a slot by the dots at its left. If your slots are grouped by
          date, a slot moves only within its date.
        </p>
        <p>
          You can&apos;t undo deleting a slot. To remove one you don&apos;t need, open it and choose{' '}
          <Ui>{UI.delete}</Ui>. Don&apos;t leave a slot empty: people see it as{' '}
          <Ui>{UI.untitledSlot}</Ui>.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Publish and share the link</h2>
        <Steps>
          <Step>
            <p>
              You can check your signup first. Choose <Ui>{UI.preview}</Ui> at the top of the page.
              On a phone, choose the three dots at the top, then <Ui>{UI.preview}</Ui>. It opens in
              a new tab and shows what people will see.
            </p>
          </Step>
          <Step>
            <p>
              When you publish, anyone with the link can sign up. Choose <Ui>{UI.publish}</Ui> at
              the top of the page. On a phone, it&apos;s at the bottom of the screen.
            </p>
            <Note>
              <p>
                If every slot is empty, you&apos;ll see <Ui>{UI.nothingYet}</Ui>, and your signup
                isn&apos;t published. Choose <Ui>{UI.fillItIn}</Ui> to open the first slot. Fill it
                in, then choose <Ui>{UI.publish}</Ui> again.
              </p>
            </Note>
            <p>
              Once it&apos;s published, you&apos;ll see <Ui>{UI.sendTheLink}</Ui>. Nobody has the
              link until you send it.
            </p>
            <Screenshot
              src="/help/create-and-publish-a-signup/share-panel.png"
              alt="The panel that opens after publishing, with the link, Copy link, a message to send, Copy message, Email it, a QR code and Print sheet."
              width={420}
              height={527}
            />
          </Step>
          <Step>
            <p>Choose a way to send it:</p>
            <ul className="list-disc space-y-2 pl-6">
              <li>
                <Ui>{UI.copyLink}</Ui> copies the link. Paste it into an email or a group chat.
              </li>
              <li>
                There&apos;s a message to send with the link. It names your signup. If the slots
                have dates, it gives them. If every slot has the same time, it gives that too. If
                every slot has a limit, it says how many spots are open. It also says that nobody
                needs an account to sign up. You can change the message. <Ui>{UI.copyMessage}</Ui>{' '}
                copies it, with the link. <Ui>{UI.emailIt}</Ui> opens your email app with it.
              </li>
              <li>
                On most phones, <Ui>{UI.shareOnPhone}</Ui> is there instead of those two. It opens
                your phone&apos;s share menu, with the message and the link.
              </li>
              <li>
                For a flyer or a sign-up table, choose <Ui>{UI.downloadQr}</Ui> to save a QR code of
                the link, with your signup&apos;s title under it. On a phone, choose{' '}
                <Ui>{UI.qrOnPhone}</Ui> to show the code, then <Ui>{UI.saveImage}</Ui>. Most phones
                then open their share menu, where you can save the picture or send it. Choose{' '}
                <Ui>{UI.hideQrCode}</Ui> to put the code away.
              </li>
              <li>
                To put up a notice, choose <Ui>{UI.printSheet}</Ui>. It opens a page to print, in a
                new tab. The page has your signup&apos;s title and its slots. It shows how many
                spots are left in each slot with a limit. It has a QR code of the link too, but
                never shows who signed up. Choose <Ui>{UI.print}</Ui> to print it. It says which day
                its counts are from, since paper doesn&apos;t change when people sign up.
              </li>
            </ul>
          </Step>
          <Step>
            <p>
              To send the link again later, choose <Ui>{UI.share}</Ui>. It&apos;s at the top of the
              page, or at the bottom of the screen on a phone. Or, next to <Ui>{UI.publicLink}</Ui>,
              choose the copy button.
            </p>
            <p>
              Your signup is marked <Ui>{UI.open}</Ui> at the top of the page. Next to the link, you
              can see how many spots are taken. On a phone, that&apos;s beside <Ui>{UI.share}</Ui>.
            </p>
            <Screenshot
              src="/help/create-and-publish-a-signup/published.png"
              alt="The top of a signup marked open, with the public link, its copy button and how many spots are taken."
              width={605}
              height={110}
            />
          </Step>
        </Steps>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">What happens next</h2>
        <ul className="list-disc space-y-2 pl-6">
          <li>
            People open the link and choose <Ui>{UI.signUp}</Ui> on a slot. They type their name and
            email address, and can add a note. You can make the email address optional, as shown
            below.
          </li>
          <li>
            A slot with more than one spot shows how many are left, like 1 left. People can take
            more than one spot at a time. When a slot is full, nobody else can choose it.
          </li>
          <li>
            Each person who gives an email address gets an email saying they&apos;re signed up. It
            has a link they can use to change or cancel. Everyone sees the link on screen after
            signing up, and people who gave no email address need to save it.
          </li>
          <li>
            If nobody has signed up {UNSEEN_EMAIL_AFTER} after you publish, and nobody else seems to
            have opened your signup, you get one email about it. It has your signup&apos;s link, a
            message to send with it and a sheet to print. It also has a link to stop these emails.
            Your site can also turn these emails off for everyone.
          </li>
          <li>
            Search engines are asked not to list signup pages. Anyone with the link can open yours,
            so share it only with the people you want.
          </li>
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Reminders</h2>
        <p>
          If a slot has a date, people who take it and gave an email address get a reminder email{' '}
          {REMINDER_LEAD_WORDS}. Someone who signs up less than {CUTOFF} before their slot
          doesn&apos;t get one, because their confirmation email already has the details. Each
          reminder has a link to stop them.
        </p>
        <p>
          If you change the date or time of a slot people have taken, they get an email. It comes
          about {SLOT_CHANGE_DELAY} after your last change, with the new details. This goes with
          reminders: if you turn reminders off, nobody is told when you move a slot.
        </p>
        <p>Reminders are on for every new signup. To turn them off:</p>
        <Steps>
          <Step>
            <p>
              Choose <Ui>{UI.fields}</Ui> at the top of your signup.
            </p>
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.date}</Ui>.
            </p>
          </Step>
          <Step>
            <p>
              Clear <Ui>{UI.reminderToggle}</Ui>, then choose <Ui>{UI.save}</Ui>.
            </p>
          </Step>
        </Steps>
        <p>
          To check whether reminders are on, look under <Ui>{UI.reminders}</Ui> on your
          signup&apos;s <Ui>{UI.settings}</Ui> tab.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">
          Let people sign up without an email
        </h2>
        <p>
          A signup asks people for their email address unless you make it optional. Someone who
          leaves it blank gets no emails at all, not even reminders. They need to save the link they
          see after signing up. Only the browser they used remembers it.
        </p>
        <p>To make the email address optional:</p>
        <Steps>
          <Step>
            <p>
              Under your signup&apos;s title, choose the <Ui>{UI.settings}</Ui> tab.
            </p>
          </Step>
          <Step>
            <p>
              In <Ui>{UI.signupForm}</Ui>, under <Ui>{UI.askForEmail}</Ui>, choose{' '}
              <Ui>{UI.emailOptional}</Ui>. Once you save, the email box on your signup says{' '}
              <Ui>{UI.emailBoxOptional}</Ui>.
            </p>
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.save}</Ui>. You&apos;ll see <Ui>{UI.saved}</Ui>.
            </p>
            <Screenshot
              src="/help/create-and-publish-a-signup/email-setting.png"
              alt="The Settings tab, with Optional chosen for Ask for an email address, the signup's language below it, and Saved next to the Save button."
              width={672}
              height={411}
            />
          </Step>
        </Steps>
        <p>
          If someone who left it blank loses their link, ask them to sign up again. If their slot is
          full, remove them on the <Ui>{UI.responses}</Ui> tab first, so there&apos;s room.
          Otherwise they show up there twice, and the old one is higher up the list. Remove that
          one.
        </p>
        <p>
          You can switch back to <Ui>{UI.emailRequired}</Ui> later. Only people who sign up after
          that are asked for an email address. Anyone who signed up without one keeps their spot.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Change your signup&apos;s language</h2>
        <p>
          Your signup&apos;s page and the emails people get from it use one language for the words{' '}
          {INSTANCE_NAME} writes: buttons, messages and dates. Your title, slots and fields stay as
          you typed them, so write them in the same language.
        </p>
        <p>
          A new signup starts in your own language, which your own screens use too. To see or change
          it, choose your email address at the top of any page in your account, or{' '}
          <Ui>{UI.account}</Ui> on a phone. It&apos;s under <Ui>{UI.language}</Ui>.
        </p>
        <p>To change one signup&apos;s language:</p>
        <Steps>
          <Step>
            <p>
              Under your signup&apos;s title, choose the <Ui>{UI.settings}</Ui> tab.
            </p>
          </Step>
          <Step>
            <p>
              Under <Ui>{UI.signupLanguage}</Ui>, choose a language.
              {OTHER_LANGUAGE ? (
                <>
                  {' '}
                  Each one is written in its own words, like {languageName(OTHER_LANGUAGE)} for{' '}
                  {languageName(OTHER_LANGUAGE, 'en')}.
                </>
              ) : null}
            </p>
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.save}</Ui>. You&apos;ll see <Ui>{UI.saved}</Ui>.
            </p>
            <Screenshot
              src="/help/create-and-publish-a-signup/signup-language.png"
              alt={`The Settings tab, with ${languageName(OTHER_LANGUAGE ?? 'en')} chosen under Signup language, and Saved next to the Save button.`}
              width={672}
              height={371}
            />
          </Step>
        </Steps>
        <p>
          People who already signed up see the new language too: on the signup page, and in the
          emails they get from then on.
        </p>
      </section>
    </>
  );
}
