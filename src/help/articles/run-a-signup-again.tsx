import Link from 'next/link';
import { RUN_AGAIN_AFTER_LAST_SLOT } from '@/lib/lifetimes';
import { Bullets, HelpSection, Screenshot, Step, Steps, Ui } from '../components';
import { UI } from './run-a-signup-again.ui';

export { UI };

export function RunASignupAgain() {
  return (
    <>
      <p>
        If you run the same signup again, like snack duty every season, you can copy it instead of
        starting over. You get a new draft with the same slots and fields, and you can move its
        dates to the next time.
      </p>
      <p>
        A slot is one thing people can sign up for, like snacks for one game. A field is a detail
        every slot has, like its date.
      </p>

      <HelpSection title="Make a copy">
        <p>The signup you copy stays as it is, and nobody gets an email about the copy.</p>
        <Steps>
          <Step>
            <p>
              On the <Ui>{UI.yourSignups}</Ui> page, choose the signup you want to run again.
            </p>
          </Step>
          <Step>
            <p>
              Choose the <Ui>{UI.settings}</Ui> tab. Near the bottom, above{' '}
              <Ui>{UI.deleteThisSignup}</Ui>, you&apos;ll see <Ui>{UI.runItAgain}</Ui>.
            </p>
          </Step>
          <Step>
            <p>
              In the <Ui>{UI.title}</Ui> box, give the copy its own title, like the next
              season&apos;s name. It starts with your signup&apos;s title.
            </p>
          </Step>
          <Step>
            <p>
              The <Ui>{UI.description}</Ui> box starts with your signup&apos;s description. People
              see it at the top of the copy&apos;s page, so change any dates or details that will be
              different next time.
            </p>
          </Step>
          <Step>
            <p>
              In the <Ui>{UI.firstDate}</Ui> box, choose the day the copy starts. It can be today or
              a later day. Under the box you can see the day your dates start now. To keep the dates
              as they are, leave it blank.
            </p>
            <Screenshot
              src="/help/run-a-signup-again/use-it-again.png"
              alt="Run it again on the Settings tab, with the new title Snack duty — Autumn season, a description naming the first game on Saturday 7 September, a new first date of 7 September 2030, the line under it giving the first date now, Saturday 6 April 2030, and a Make a copy button."
              width={358}
              height={624}
            />
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.makeACopy}</Ui>.
            </p>
          </Step>
        </Steps>
        <p>
          The copy opens on its <Ui>{UI.build}</Ui> tab, marked <Ui>{UI.draft}</Ui>. Nobody else can
          see it yet. Check its slots, then publish it the same way as{' '}
          <Link href="/help/create-and-publish-a-signup" className="text-brand underline">
            your first signup
          </Link>
          . The copy has a new link, so share that one.
        </p>
      </HelpSection>

      <HelpSection title="Once your signup is over">
        <p>
          When your signup is closed, you&apos;ll see <Ui>{UI.runItAgainLink}</Ui>. It takes you
          straight to <Ui>{UI.runItAgain}</Ui> on the <Ui>{UI.settings}</Ui> tab, so you can start
          at step 3. You&apos;ll see it only if you can change the signup.
        </p>
        <Bullets>
          <li>
            On the <Ui>{UI.yourSignups}</Ui> page, it&apos;s under your signup.
          </li>
          <li>
            On your signup&apos;s page, it&apos;s at the top, before <Ui>{UI.preview}</Ui>. On a
            phone, choose the three dots next to your signup&apos;s title first.
          </li>
        </Bullets>
        <Screenshot
          src="/help/run-a-signup-again/run-it-again.png"
          alt="A closed signup on the Your signups page, with Run it again under it."
          width={356}
          height={104}
        />
        <p>
          If every slot has a date, you&apos;ll also see it {RUN_AGAIN_AFTER_LAST_SLOT} after the
          last slot, even if you never close your signup.
        </p>
        <p>
          You&apos;ll see it too once an AI assistant has archived your signup, or once a closing
          time it gave your signup has passed.
        </p>
      </HelpSection>

      <HelpSection title="How the dates move">
        <Bullets>
          <li>
            The earliest date in your slots moves to the day you choose. Every other date moves by
            the same number of days, so the gaps between them stay the same.
          </li>
          <li>
            To keep each slot on the same day of the week, choose the same day of the week as your
            first date. The line under the box names it.
          </li>
          <li>
            If all your dates have passed, the line under the box says so. Choose a new first date,
            or the copy keeps the old dates.
          </li>
          <li>
            If you choose a day that has passed, no copy is made. A message under the box asks for
            today or a later day. Change the date and choose <Ui>{UI.makeACopy}</Ui> again.
          </li>
          <li>
            Only dates in a date field move. Times stay the same, and so does a date typed into a
            text field, like &ldquo;Sat 9am&rdquo;. Dates in your description don&apos;t move
            either, so change them in the <Ui>{UI.description}</Ui> box.
          </li>
          <li>
            You&apos;ll see <Ui>{UI.firstDate}</Ui> only when your slots have dates.
          </li>
          <li>If your signup sends reminder emails, they follow the new dates.</li>
        </Bullets>
      </HelpSection>

      <HelpSection title="What the copy has">
        <Bullets>
          <li>
            The description you left in the <Ui>{UI.description}</Ui> box.
          </li>
          <li>
            The same fields and slots, in the same order, with the same number of spots in each
            slot.
          </li>
          <li>The same settings, like whether people have to give an email.</li>
          <li>Nobody signed up. Everyone on your old signup keeps their spot there.</li>
          <li>
            If an AI assistant gave your signup a closing time, the copy doesn&apos;t have one.
          </li>
        </Bullets>
        <p>
          The signup you copied doesn&apos;t change. It keeps its link, its people and whether
          it&apos;s open or closed.
        </p>
      </HelpSection>
    </>
  );
}
