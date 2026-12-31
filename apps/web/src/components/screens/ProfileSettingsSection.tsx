import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { UserRound } from 'lucide-react';
import { saveProfilePreferences } from '../../api/profile';
import { useProfilePreferences } from '../../state/profile-preferences';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { SettingsGroup, SettingsRow } from './SettingsLayout';
import {
  AVATAR_ACCEPT_ATTR,
  avatarFileToDataUrl,
} from './profile-image';

type AvatarTarget = 'avatar' | 'assistant';

export function ProfileSettingsSection() {
  const preferences = useProfilePreferences();
  const [displayName, setDisplayName] = useState('');
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | undefined>(undefined);
  const [assistantAvatarDataUrl, setAssistantAvatarDataUrl] = useState<string | undefined>(
    undefined,
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [processing, setProcessing] = useState<AvatarTarget | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const assistantInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (dirty) return;
    setDisplayName(preferences.displayName ?? '');
    setAvatarDataUrl(preferences.avatarDataUrl);
    setAssistantAvatarDataUrl(preferences.assistantAvatarDataUrl);
  }, [preferences, dirty]);

  const handleFile = async (file: File | undefined, target: AvatarTarget) => {
    if (!file) return;
    setProcessing(target);
    try {
      const dataUrl = await avatarFileToDataUrl(file);
      if (target === 'avatar') setAvatarDataUrl(dataUrl);
      else setAssistantAvatarDataUrl(dataUrl);
      setDirty(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setProcessing(null);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveProfilePreferences({
        displayName: displayName.trim(),
        avatarDataUrl: avatarDataUrl ?? null,
        assistantAvatarDataUrl: assistantAvatarDataUrl ?? null,
      });
      setDirty(false);
      toast.success('Profile saved');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsGroup title="Profile" icon={UserRound}>
      <SettingsRow
        title="Display name"
        description="Shown on your messages in chat. Up to 80 characters."
      >
        <Input
          type="text"
          value={displayName}
          maxLength={80}
          onChange={(event) => {
            setDisplayName(event.target.value);
            setDirty(true);
          }}
          placeholder="You"
          data-testid="profile-display-name-input"
          className="h-8 w-56 text-xs"
        />
      </SettingsRow>

      <SettingsRow
        title="Avatar"
        description="Upload an image for your chat messages. Resized locally to 160px."
      >
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={avatarInputRef}
            type="file"
            accept={AVATAR_ACCEPT_ATTR}
            className="hidden"
            data-testid="profile-avatar-input"
            onChange={(event) => {
              const next = event.target.files?.[0];
              event.target.value = '';
              void handleFile(next, 'avatar');
            }}
          />
          {avatarDataUrl && (
            <img
              src={avatarDataUrl}
              alt="Your avatar preview"
              data-testid="profile-avatar-preview"
              className="h-9 w-9 rounded-full border border-[var(--cv-border)] object-cover"
            />
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={processing !== null}
            onClick={() => avatarInputRef.current?.click()}
            data-testid="profile-avatar-upload-btn"
          >
            {processing === 'avatar' ? 'Processing…' : 'Upload avatar'}
          </Button>
          {avatarDataUrl && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setAvatarDataUrl(undefined);
                setDirty(true);
              }}
              data-testid="profile-avatar-remove-btn"
            >
              Remove
            </Button>
          )}
        </div>
      </SettingsRow>

      <SettingsRow
        title="Assistant avatar"
        description="Optional image shown on assistant messages."
      >
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={assistantInputRef}
            type="file"
            accept={AVATAR_ACCEPT_ATTR}
            className="hidden"
            data-testid="profile-assistant-avatar-input"
            onChange={(event) => {
              const next = event.target.files?.[0];
              event.target.value = '';
              void handleFile(next, 'assistant');
            }}
          />
          {assistantAvatarDataUrl && (
            <img
              src={assistantAvatarDataUrl}
              alt="Assistant avatar preview"
              data-testid="profile-assistant-avatar-preview"
              className="h-9 w-9 rounded-full border border-[var(--cv-border)] object-cover"
            />
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={processing !== null}
            onClick={() => assistantInputRef.current?.click()}
            data-testid="profile-assistant-avatar-upload-btn"
          >
            {processing === 'assistant' ? 'Processing…' : 'Upload assistant avatar'}
          </Button>
          {assistantAvatarDataUrl && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setAssistantAvatarDataUrl(undefined);
                setDirty(true);
              }}
              data-testid="profile-assistant-avatar-remove-btn"
            >
              Remove
            </Button>
          )}
        </div>
      </SettingsRow>

      <div className="flex justify-end py-4">
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={saving || processing !== null}
          onClick={() => void handleSave()}
          data-testid="profile-save-btn"
        >
          {saving ? 'Saving…' : 'Save profile'}
        </Button>
      </div>
    </SettingsGroup>
  );
}

export default ProfileSettingsSection;
