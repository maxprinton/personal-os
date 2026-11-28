-- Personal OS - 0082: Read aloud (BL-126) follow-up. The tts-audio bucket also accepts WAV, the fallback
-- the app saves when a browser can't load the MP3 encoder (MP3 stays the normal format). Safe to run twice.
update storage.buckets
set allowed_mime_types = array['audio/mpeg', 'audio/wav']
where id = 'tts-audio';
