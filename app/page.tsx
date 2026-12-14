"use client";

import { useEffect, useState } from "react";

export default function Home() {
  const [message, setMessage] = useState("Loading…");

  useEffect(() => {
    fetch(process.env.NEXT_PUBLIC_API_URL!)
      .then((res) => res.json())
      .then((data) => setMessage(data.db_time ?? JSON.stringify(data)))
      .catch((err) => setMessage(String(err)));
  }, []);

  return <main>{message}</main>;
}