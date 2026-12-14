import { useEffect, useState } from "react";
import { findSticker, stickerImageUrl } from "@/lib/stickers";

const StickerBubble = ({ stickerId }: { stickerId: number }) => {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setSrc("");
    setFailed(false);
    void findSticker(stickerId).then((sticker) => {
      if (!active) return;
      if (sticker?.image_url) setSrc(stickerImageUrl(sticker.image_url));
      else setFailed(true);
    }).catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
    };
  }, [stickerId]);

  if (failed) return <div data-sticker-message="true" className="p-3 text-xs text-muted-foreground">Стикер недоступен</div>;

  if (!src) {
    return <div data-sticker-message="true" className="h-24 w-24 animate-pulse" aria-label="Загрузка стикера" />;
  }

  return (
    <img
      data-sticker-message="true"
      src={src}
      onError={() => setFailed(true)}
      alt="Стикер"
      className="block h-auto max-h-52 w-auto max-w-[min(220px,60vw)] select-none object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.5)] dark:drop-shadow-[0_0_1px_rgba(255,255,255,0.65)]"
      draggable={false}
    />
  );
};

export default StickerBubble;
