import { useAuth } from '../contexts/AuthContext';
import { PhoneVerify } from './PhoneVerify';

/** Full screen step every account must finish: add a phone number and confirm it with the texted code. */
export function PhoneGate() {
  const { user, setUser, logout } = useAuth();
  return (
    <div className="center-fill col phone-gate">
      <div className="card stack" style={{ maxWidth: 420, width: '100%' }}>
        <h1>Confirm your phone number</h1>
        <p className="muted">A phone number is required to use MYYCHAT. It keeps accounts real and lets friends find you. We will text you a code.</p>
        <PhoneVerify initialPhone={user?.phone} onDone={setUser} />
        <button type="button" className="btn btn-ghost" onClick={() => void logout()}>Sign out</button>
      </div>
    </div>
  );
}
