import {
  ACCESS_TOKEN_LIFETIME,
  CONNECTION_IDLE_LIMIT,
  CONNECTION_REQUEST_LIFETIME,
  GRANT_LIFETIME,
} from '@/lib/lifetimes';
import { APP_ORIGIN, INSTANCE_NAME } from '@/lib/site-config';
import { MCP_RESOURCE_PATH } from '@/oauth/config';
import { CopyText, Screenshot, Step, Steps, Ui } from '../components';
import { UI } from './connect-an-ai-assistant.ui';

export { UI };

// Every site has its own address, so this is built, never typed.
const MCP_ADDRESS = `${APP_ORIGIN}${MCP_RESOURCE_PATH}`;

export function ConnectAnAiAssistant() {
  return (
    <>
      <p>
        You can connect an AI assistant, like Claude or ChatGPT, to your {INSTANCE_NAME} account.
        Then you can ask it to make a signup for you, or to change one you already have.
      </p>
      <p>You see what it asks to do before you allow it, and you can disconnect it at any time.</p>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">What an assistant can do</h2>
        <p>
          A slot is one thing people can sign up for. A spot is one place in a slot. With the
          permissions you allow, an assistant can work on your signups the way you do:
        </p>
        <ul className="list-disc space-y-2 pl-6">
          <li>See your signups, their slots, and how many spots in each slot are taken.</li>
          <li>
            Make a new signup with all its slots. It starts as a draft, so nobody can sign up until
            it&apos;s published.
          </li>
          <li>
            Change a signup&apos;s title, description, closing time, reminder emails, fields and
            slots. A field is a detail every slot has, like its date.
          </li>
          <li>
            Make the email address optional for people who sign up, or required again. Anyone who
            leaves it out gets no emails.
          </li>
          <li>
            Publish, close, reopen, archive or delete a signup. Archiving or deleting can&apos;t be
            undone.
          </li>
        </ul>
        <p>It can&apos;t see the names or email addresses of people who sign up.</p>
        <p>
          It acts as you, so it can&apos;t do anything you couldn&apos;t do yourself. What it reads
          from your signups goes to whoever runs the assistant, the same as anything you type to it.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">
          Add {INSTANCE_NAME} to your assistant
        </h2>
        <p>Your assistant needs this address:</p>
        <CopyText>{MCP_ADDRESS}</CopyText>
        <p>
          Assistants call what you&apos;re adding a connector, a plugin, or an MCP server. MCP is a
          shared standard that lets AI assistants connect to other apps.
        </p>
        <p>
          The steps below happen in your assistant, not in {INSTANCE_NAME}, and its menus change
          from time to time. If a name doesn&apos;t match, look in its menus or settings for
          connectors or plugins. You may need a computer: some assistants don&apos;t let you add a
          connector from their phone app.
        </p>
        <ul className="list-disc space-y-3 pl-6">
          <li className="space-y-3">
            <p>
              In Claude, on a Team or Enterprise plan, an owner adds {INSTANCE_NAME} for everyone
              first. Then you go to Customize, then Connectors, and choose Connect next to it.
            </p>
            <p>On any other plan:</p>
            <Steps>
              <Step>Go to Customize, then Connectors.</Step>
              <Step>Choose Add, then Add custom connector.</Step>
              <Step>
                Give it a name, like {INSTANCE_NAME}, and paste the address. Then choose Continue.
              </Step>
              <Step>Keep the sign-in settings Claude suggests. Choose Continue, then Add.</Step>
            </Steps>
          </li>
          <li className="space-y-3">
            <p>
              In ChatGPT, use its website, not the phone app. If you use ChatGPT through work, your
              admin may have to add {INSTANCE_NAME} for you.
            </p>
            <Steps>
              <Step>Go to Plugins.</Step>
              <Step>
                Choose the plus button, then Add custom MCP server. If you don&apos;t see it, turn
                on developer mode in ChatGPT&apos;s settings first.
              </Step>
              <Step>Give it a name, like {INSTANCE_NAME}, and paste the address.</Step>
              <Step>
                For authentication, choose OAuth. That&apos;s how ChatGPT asks you to sign in to{' '}
                {INSTANCE_NAME}.
              </Step>
              <Step>
                ChatGPT warns you to add only servers you trust. Tick the box to say you understand.
              </Step>
              <Step>Choose Create as a plugin.</Step>
              <Step>Install the plugin from Plugins.</Step>
            </Steps>
          </li>
          <li className="space-y-3">
            <p>In Claude Code, run this command:</p>
            <CopyText>{`claude mcp add --transport http opensignup ${MCP_ADDRESS}`}</CopyText>
            <p>Then type /mcp in Claude Code, and choose opensignup to sign in.</p>
          </li>
          <li>
            In another assistant, look for a way to add a connector, a plugin or an MCP server.
          </li>
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Approve the connection</h2>
        <Steps>
          <Step>
            <p>
              When you add {INSTANCE_NAME}, or the first time you use it, your assistant opens{' '}
              {INSTANCE_NAME} in your browser. If you aren&apos;t signed in, sign in first.
            </p>
            <p>
              If you sign in by email and read the email on another device, or in another browser,
              don&apos;t use its link. Type its code in the window you started in instead, then
              choose <Ui>{UI.signInWithCode}</Ui>.
            </p>
            <p>
              If the page says <Ui>{UI.expired}</Ui>, go back to your assistant and start again.
            </p>
          </Step>
          <Step>
            <p>
              The page calls your assistant an app. It asks if you want to let a website, like
              claude.ai, use your account.
            </p>
            <p>
              {INSTANCE_NAME} gets the app&apos;s details from that website. The app picks its own
              name, so go by the website. Only allow it if you trust that website.
            </p>
            <p>
              If the people who run your site set the app up for you, the page says so instead of
              naming a website.
            </p>
          </Step>
          <Step>
            <p>
              Under <Ui>{UI.willBeAbleTo}</Ui>, read what your assistant is asking for. It can ask
              for:
            </p>
            <ul className="list-disc space-y-2 pl-6">
              <li>
                <Ui>{UI.seeSignups}</Ui>, including how many spots are taken.
              </li>
              <li>
                <Ui>{UI.editSignups}</Ui>. This covers everything that changes a signup, including
                publishing and deleting it.
              </li>
              <li>
                <Ui>{UI.seePeople}</Ui>. Assistants aren&apos;t offered this, so most don&apos;t ask
                for it. Even if you allow it, no assistant can read these details. If one asks
                anyway, the page shows it in amber with a warning.
              </li>
            </ul>
            <p>You allow everything on the list, or nothing.</p>
            <Screenshot
              src="/help/connect-an-ai-assistant/approve.png"
              alt="The approval page, listing what the app will be able to do, with Allow and Don't allow buttons below."
              width={704}
              height={277}
            />
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.allow}</Ui>. If you choose <Ui>{UI.dontAllow}</Ui> instead, nothing new
              is connected.
            </p>
          </Step>
          <Step>
            <p>
              Go back to your assistant and finish any steps above that are left. Then it can work
              on your signups.
            </p>
          </Step>
        </Steps>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Try it</h2>
        <p>
          In ChatGPT, type @ in your message and choose the plugin. Do it again in each later
          message that needs {INSTANCE_NAME}.
        </p>
        <p>Ask for a signup in your own words. For example:</p>
        <blockquote className="border-l-4 border-surface-sunk pl-4 italic">
          Make a snack duty signup for six Saturday games, starting 3 October. Two families bring
          snacks to each game.
        </blockquote>
        <blockquote className="border-l-4 border-surface-sunk pl-4 italic">
          Set up parent-teacher conferences on 11 March: 15-minute slots from 3:30pm to 5pm, one
          family per slot.
        </blockquote>
        <p>
          The assistant makes it as a draft. You&apos;ll find it on the <Ui>{UI.yourSignups}</Ui>{' '}
          page, marked draft. Check every slot there before you publish.
        </p>
        <p>
          When it looks right, publish it yourself or ask the assistant to. Then it&apos;s open, and
          anyone with the link can sign up.
        </p>
        <p>Later, ask how a signup is going, or change it. For example:</p>
        <blockquote className="border-l-4 border-surface-sunk pl-4 italic">
          Which slots on my food drive signup still have spots free? Add a shift from 3pm to 6pm on
          17 April, for six people.
        </blockquote>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">How long a connection lasts</h2>
        <ul className="list-disc space-y-2 pl-6">
          <li>
            A connection lasts up to {GRANT_LIFETIME} from the first time you choose{' '}
            <Ui>{UI.allow}</Ui>. After that, you need to approve it again.
          </li>
          <li>
            If your assistant doesn&apos;t work on your signups for {CONNECTION_IDLE_LIMIT}, you
            need to approve it again sooner.
          </li>
          <li>
            If you approve the same assistant again, it keeps the connection you have. It
            doesn&apos;t add a second one, or restart the {GRANT_LIFETIME}.
          </li>
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Disconnect an assistant</h2>
        <p>
          Disconnecting stops an assistant from working on your signups. You can connect it again
          later.
        </p>
        <Steps>
          <Step>
            <p>
              Choose your email address at the top of any page in your account. On a phone, it says{' '}
              <Ui>{UI.account}</Ui>.
            </p>
          </Step>
          <Step>
            <p>
              Choose <Ui>{UI.connectedApps}</Ui>. Each assistant shows its website or name, what you
              allowed it to do, and when it was last used.
            </p>
          </Step>
          <Step>
            <p>
              An assistant can keep working for up to {ACCESS_TOKEN_LIFETIME} after you disconnect
              it, and nobody can cut that short. Next to the assistant, choose{' '}
              <Ui>{UI.disconnect}</Ui>.
            </p>
          </Step>
        </Steps>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">If it doesn&apos;t work</h2>
        <ul className="list-disc space-y-3 pl-6">
          <li className="space-y-2">
            <p>
              The page says <Ui>{UI.expired}</Ui>. A request lasts {CONNECTION_REQUEST_LIFETIME},
              and works only in the browser that started it. So you also see this if you open the
              sign-in email&apos;s link in another browser.
            </p>
            <p>
              Go back to your assistant and start again. If you sign in by email, you get a new
              email. Type the code from the new one, and choose <Ui>{UI.signInWithCode}</Ui>.
            </p>
          </li>
          <li>
            The approval page names the wrong email address. Choose <Ui>{UI.switchAccount}</Ui>,
            below the buttons, and sign in with the right one.
          </li>
          <li className="space-y-2">
            <p>
              Your assistant asks you to connect again. That happens {GRANT_LIFETIME} after you
              first choose <Ui>{UI.allow}</Ui>, after {CONNECTION_IDLE_LIMIT} without working on
              your signups, or after you disconnect it. Approve it again as you did the first time.
            </p>
            <p>
              It can also ask when it wants to do something you haven&apos;t allowed yet. The
              approval page lists what it&apos;s asking for.
            </p>
          </li>
          <li>
            On a Team or Enterprise plan, Claude may not let you add {INSTANCE_NAME} yourself.
            That&apos;s Claude&apos;s rule: on those plans, an owner of your Claude organization
            adds connectors for everyone. Ask one to add it.
          </li>
          <li>
            People who open your signup&apos;s link see <Ui>{UI.notReady}</Ui>. What your assistant
            makes is a draft. Publish it, or ask your assistant to.
          </li>
        </ul>
      </section>
    </>
  );
}
