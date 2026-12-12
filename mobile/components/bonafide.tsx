import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { openInAppDoc } from "../lib/in-app-doc";
import { act } from "../lib/mutate";
import { useSession } from "../lib/session";
import { Button, Chip, Input, Modal } from "./ui";

// Same keys as lib/bonafide.ts BONAFIDE_PURPOSES.
const PURPOSES = [
  { key: "BANK", label: "Bank account" },
  { key: "SCHOLARSHIP", label: "Scholarship" },
  { key: "PASSPORT", label: "Passport" },
  { key: "AADHAAR", label: "Aadhaar" },
  { key: "TRAVEL", label: "Travel concession" },
  { key: "SPORTS", label: "Sports / competition" },
  { key: "OTHER", label: "Other" },
];
const CONDUCTS = ["Good", "Very good", "Excellent", ""];
const REPEAT_DAYS = 30;

type Issued = { id: string; documentNumber: string; issuedAt: string; status: string; purposeKey: string; purpose: string; documentUrl: string };

const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/**
 * Bonafide certificate for one current student: pick why it is needed, issue, print or send.
 * The wording comes from the school record on the server; earlier bonafides can be reprinted instead.
 */
export function BonafideButton({
  student,
  documentData,
  former,
  onIssued,
}: {
  student: { id: string; name: string };
  /** School and student record (the same data the Documents button sends). */
  documentData?: Record<string, unknown>;
  /** Student has left: a bonafide is not possible, a TC is. */
  former?: boolean;
  onIssued?: () => void | Promise<void>;
}) {
  const { token } = useSession();
  const [open, setOpen] = useState(false);
  const [purpose, setPurpose] = useState("BANK");
  const [other, setOther] = useState("");
  const [conduct, setConduct] = useState("Good");
  const [addressedTo, setAddressedTo] = useState("");
  const [history, setHistory] = useState<Issued[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setPurpose("BANK");
    setOther("");
    setConduct("Good");
    setAddressedTo("");
    setError("");
    act<{ issued: Issued[] }>(token, "bonafideHistory", { studentId: student.id })
      .then((result) => setHistory(result.issued || []))
      .catch(() => setHistory([]));
  }, [open, student.id, token]);

  const otherText = other.trim();
  const since = Date.now() - REPEAT_DAYS * 24 * 60 * 60 * 1000;
  const repeat = history.find(
    (row) =>
      row.status === "VALID" &&
      new Date(row.issuedAt).getTime() >= since &&
      row.purposeKey === purpose &&
      (purpose !== "OTHER" || row.purpose.toLowerCase() === otherText.toLowerCase())
  );
  const ready = purpose !== "OTHER" || otherText.length > 0;

  async function issue() {
    setBusy(true);
    setError("");
    try {
      const result = await act<{ documentUrl: string; documentNumber: string }>(token, "issueDocument", {
        templateId: "builtin:BONAFIDE",
        subjectType: "STUDENT",
        subjectId: student.id,
        subjectLabel: student.name,
        data: { ...(documentData || {}), document: {}, bonafide: { purpose, purposeText: otherText, conduct, addressedTo: addressedTo.trim() } },
      });
      setOpen(false);
      await onIssued?.();
      openInAppDoc(result.documentUrl, `Bonafide · ${result.documentNumber}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not issue the bonafide.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="ghost" onPress={() => setOpen(true)}>
        Bonafide
      </Button>
      <Modal
        open={open}
        title={`Bonafide · ${student.name}`}
        sheetOnPhone
        onClose={() => setOpen(false)}
        footer={
          former ? (
            <Button variant="ghost" onPress={() => setOpen(false)}>
              Close
            </Button>
          ) : (
            <View className="flex-row items-center justify-end gap-2">
              {repeat ? (
                <Button variant="ghost" onPress={() => { setOpen(false); openInAppDoc(repeat.documentUrl, `Bonafide · ${repeat.documentNumber}`); }}>
                  Reprint
                </Button>
              ) : null}
              <Button disabled={busy || !ready} onPress={() => void issue()}>
                {busy ? "Issuing…" : repeat ? "Issue new anyway" : "Issue bonafide"}
              </Button>
            </View>
          )
        }
      >
        {former ? (
          <Text className="text-[14px] leading-5 text-ink-700">
            {student.name} has left the school, so a bonafide can't be issued. Issue a transfer certificate instead.
          </Text>
        ) : (
          <View className="gap-5">
            <Text className="text-[13px] leading-5 text-ink-500">
              Confirms {student.name.split(" ")[0]} is studying here this session. Name, class, parent and date of birth come from the school record.
            </Text>

            <View className="gap-2">
              <Text className="text-[13px] font-semibold text-ink-900">What is it for?</Text>
              <View className="flex-row flex-wrap gap-2">
                {PURPOSES.map((row) => (
                  <Chip key={row.key} label={row.label} active={purpose === row.key} onPress={() => setPurpose(row.key)} />
                ))}
              </View>
              {purpose === "OTHER" ? (
                <Input value={other} onChangeText={setOther} placeholder="e.g. applying for a gas connection" maxLength={120} />
              ) : null}
            </View>

            {repeat ? (
              <View className="flex-row gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3">
                <Ionicons name="alert-circle-outline" size={18} color="#B45309" />
                <Text className="flex-1 text-[13px] leading-5 text-amber-800">
                  {`Already issued for this on ${shortDate(repeat.issuedAt)} (${repeat.documentNumber}). Reprint it, or issue a new one with a new number.`}
                </Text>
              </View>
            ) : null}

            <View className="gap-2">
              <Text className="text-[13px] font-semibold text-ink-900">Conduct</Text>
              <View className="flex-row flex-wrap gap-2">
                {CONDUCTS.map((value) => (
                  <Chip key={value || "none"} label={value || "Don't print"} active={conduct === value} onPress={() => setConduct(value)} />
                ))}
              </View>
            </View>

            <View className="gap-2">
              <Text className="text-[13px] font-semibold text-ink-900">Addressed to (optional)</Text>
              <Input value={addressedTo} onChangeText={setAddressedTo} placeholder="e.g. The Branch Manager, SBI Main Branch" maxLength={200} />
              <Text className="text-[12px] text-ink-500">Left empty, it says "To whom it may concern".</Text>
            </View>

            {history.length ? (
              <View className="gap-2">
                <Text className="text-[13px] font-semibold text-ink-900">Issued before</Text>
                <View className="overflow-hidden rounded-xl border border-ink-100 bg-white">
                  {history.slice(0, 5).map((row, index) => (
                    <Pressable
                      key={row.id}
                      onPress={() => openInAppDoc(row.documentUrl, `Bonafide · ${row.documentNumber}`)}
                      className={`flex-row items-center gap-3 px-3.5 py-2.5 active:bg-ink-50 ${index ? "border-t border-ink-100" : ""}`}
                    >
                      <View className="min-w-0 flex-1">
                        <Text className="text-[13px] font-medium text-ink-900" numberOfLines={1}>
                          {row.purpose ? row.purpose.charAt(0).toUpperCase() + row.purpose.slice(1) : "Bonafide"}
                        </Text>
                        <Text className="mt-0.5 text-xs text-ink-500" numberOfLines={1}>
                          {`${shortDate(row.issuedAt)} · ${row.documentNumber}${row.status === "VALID" ? "" : ` · ${row.status.toLowerCase()}`}`}
                        </Text>
                      </View>
                      <Ionicons name="open-outline" size={15} color="#94a3b8" />
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {error ? <Text className="text-[13px] text-red-700">{error}</Text> : null}
          </View>
        )}
      </Modal>
    </>
  );
}
