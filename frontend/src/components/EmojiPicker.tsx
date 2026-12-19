const EMOJI = '😀 😃 😄 😁 😆 😅 😂 🤣 🙂 😉 😊 😇 🥰 😍 😘 😋 😛 😜 🤪 🤔 🤨 😐 😑 😶 🙄 😏 😴 😮 😯 😲 😳 🥺 😢 😭 😤 😡 🤯 😱 😎 🤓 🥳 🤗 🤝 👍 👎 👏 🙌 🙏 💪 👋 ✌️ 🤞 👌 👀 🔥 ✨ 🎉 💯 ❤️ 🧡 💛 💚 💙 💜 🖤 💔 ☕ 🍕 🍔 🍰 🎂 🎵 📎 📷 ✅ ❌ ⭐ 🚀 🌈 ☀️ 🌙'.split(' ');

export function EmojiPicker({ onPick }: { onPick: (e: string) => void }) {
  return (
    <div className="emoji-pop" role="listbox" aria-label="Emoji">
      {EMOJI.map((e) => (
        <button key={e} type="button" role="option" aria-selected={false} aria-label={e} onClick={() => onPick(e)}>
          {e}
        </button>
      ))}
    </div>
  );
}
