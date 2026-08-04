import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputContentSizeChangeEventData,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import DateIcon from '@/assets/icons/Date.svg';
import { formatDate } from '@/lib/dates';
import { createItem } from '@/lib/drift';
import { upsertItem } from '@/lib/storage';
import type { InitialWeight } from '@/lib/types';
import { colors, fonts } from '@/theme';

const ATTENTION_LEVELS: InitialWeight[] = ['LOW', 'MEDIUM', 'HIGH'];

export default function AddItemScreen() {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  // Comfortably wider than the picker's natural size so it renders its own
  // even 7-column grid unforced (forcing it to an exact width via style
  // previously compressed the grid, squeezing the Saturday column tighter
  // than the rest) — the card just centers it and clips with a safety
  // margin against the actual screen width on narrower devices.
  const modalWidth = Math.min(345, windowWidth - 32);
  const [text, setText] = useState('');
  const [attentionLevel, setAttentionLevel] = useState<InitialWeight | null>(null);
  const [deadline, setDeadline] = useState<Date | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // The native inline picker treats a tap on the day matching its current
  // bound `value` as a no-op — no onChange fires. So a `value` that's
  // *only* a display seed (never written to `deadline`) makes today
  // permanently untappable: it's shown as selected but the field never
  // actually receives it. Fix is to make the default real, not just visual
  // — seed `deadline` itself with today the moment the picker opens (never
  // overwriting a date the user already chose), so the picker's own
  // "today" highlight and our field state agree from the start. Tapping a
  // different day still fires onChange normally; tapping today again is a
  // no-op precisely because the field already holds the right value. The ×
  // button remains the way to clear back to "no deadline" for anyone who
  // opened the picker just to look.
  function openDatePicker() {
    setDeadline((prev) => prev ?? new Date());
    setShowDatePicker(true);
  }

  // Expo Router keeps tab screens mounted across switches rather than
  // remounting them, so local state (like the picker being open) can
  // otherwise persist from a previous visit. Force it closed every time this
  // tab regains focus, so navigating here always starts from a clean state.
  useFocusEffect(
    useCallback(() => {
      setShowDatePicker(false);
    }, []),
  );
  // A genuinely hard 2-line cap, not just a visual/scroll one. Two layers:
  // 1. maxLength is a native-level, timing-independent ceiling — the input
  //    physically cannot accept a character past it, no JS round-trip
  //    involved. Sized generously for 2 lines at this width/font so it's
  //    only ever the backstop, not what typically triggers first.
  // 2. onContentSizeChange catches actual line-wrapping (which depends on
  //    which characters were typed, not just the count) and reverts to the
  //    last text confirmed to fit — refs instead of the `text` state closure
  //    so this can't lose track during a fast burst of keystrokes.
  const MAX_INPUT_LENGTH = 56;
  const MAX_INPUT_CONTENT_HEIGHT = 24 * 2 + 4; // 2 lines at lineHeight 24, plus rounding slack
  const currentTextRef = useRef('');
  const lastAcceptedTextRef = useRef('');
  // Keyboard.dismiss() alone hides the keyboard UI but doesn't reliably
  // release the TextInput's native focus (a known RN quirk, worse for
  // multiline inputs) — the input can stay the native first responder even
  // though nothing is visibly focused, so the very next tap anywhere can
  // re-trigger focus and flash the keyboard back before that tap's own
  // handler runs. Calling .blur() directly on the input, not just dismissing
  // the keyboard, actually releases it.
  const inputRef = useRef<TextInput>(null);

  function dismissKeyboard() {
    inputRef.current?.blur();
    Keyboard.dismiss();
  }

  const canSubmit = text.trim().length > 0 && attentionLevel !== null && !submitting;

  function handleTextChange(newText: string) {
    currentTextRef.current = newText;
    setText(newText);
  }

  function handleInputContentSizeChange(event: NativeSyntheticEvent<TextInputContentSizeChangeEventData>) {
    if (event.nativeEvent.contentSize.height > MAX_INPUT_CONTENT_HEIGHT) {
      currentTextRef.current = lastAcceptedTextRef.current;
      setText(lastAcceptedTextRef.current);
    } else {
      lastAcceptedTextRef.current = currentTextRef.current;
    }
  }

  function handleDateChange(event: DateTimePickerEvent, selectedDate?: Date) {
    if (Platform.OS === 'android') {
      // Android's default display is a native dialog with its own OK/Cancel
      // baked in — onChange only fires once, with the fully confirmed choice.
      setShowDatePicker(false);
      if (event.type === 'set' && selectedDate) setDeadline(selectedDate);
      return;
    }
    // iOS's inline calendar fires onChange for month/year navigation too, not
    // just a day tap, so auto-closing here would collapse the picker before
    // the user can actually pick a day. Just track the live selection and
    // let the explicit "Done" button below close it.
    if (event.type === 'set' && selectedDate) setDeadline(selectedDate);
  }

  async function handleSubmit() {
    if (!canSubmit || !attentionLevel) return;
    setSubmitting(true);
    const item = createItem(text.trim(), attentionLevel, deadline?.toISOString());
    await upsertItem(item);
    setSubmitting(false);
    setText('');
    setAttentionLevel(null);
    setDeadline(null);
    router.navigate('/');
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* No `behavior` prop (was 'padding' on iOS) — deliberately inert now.
          Every field here is absolutely positioned within `frame`, so
          KeyboardAvoidingView's padding shift moved the WHOLE form, Attention
          Level segment included, as it animated back to 0 while the keyboard
          dismissed. A real tap landing during that ~250-300ms animation hits
          wherever the segment WAS, not where it settles — RN's touch tracking
          then reads that as the finger having moved off the element and drops
          the press, needing a second tap once things stop moving. This is
          what actually reproduced the "needs a second tap" bug — confirmed by
          first ruling out a JS-driven refocus via onFocus/onBlur
          instrumentation (clean: no focus event fires after Done), which
          left a moving hit-target, not a refocus, as the only mechanism left
          that fits every symptom. The segmented control sits at y:376, well
          above where an iOS keyboard actually reaches (roughly the bottom
          300-350pt of the frame) — nothing here becomes unreachable while
          typing, so there's no real behavior to lose by leaving this inert,
          matching what Android already did unconditionally on this screen. */}
      <KeyboardAvoidingView style={styles.flex}>
        <Pressable onPress={dismissKeyboard} accessible={false}>
          <View style={styles.frame}>
            <Pressable onPress={() => router.back()} hitSlop={8} style={styles.backButton}>
              <Ionicons name="chevron-back" size={26} color={colors.black} />
            </Pressable>

            <Text style={styles.heading}>New Item</Text>

            <Text style={styles.fieldLabel}>What's on your mind?</Text>
            <TextInput
              ref={inputRef}
              style={styles.input}
              placeholder="Type here..."
              placeholderTextColor={colors.muted}
              value={text}
              onChangeText={handleTextChange}
              onContentSizeChange={handleInputContentSizeChange}
              maxLength={MAX_INPUT_LENGTH}
              multiline
              returnKeyType="done"
              blurOnSubmit
              onSubmitEditing={dismissKeyboard}
            />
            <Text style={styles.charCounter}>{MAX_INPUT_LENGTH - text.length} characters left</Text>

            <Text style={styles.attentionLabel}>Attention Level</Text>
            <View style={styles.segmentedControl}>
              {ATTENTION_LEVELS.map((level, index) => {
                const isSelected = level === attentionLevel;
                return (
                  <Pressable
                    key={level}
                    onPress={() => setAttentionLevel(level)}
                    style={[
                      styles.segment,
                      index > 0 && styles.segmentBorder,
                      isSelected && styles.segmentSelected,
                    ]}
                  >
                    <Text style={[styles.segmentText, isSelected && styles.segmentTextSelected]}>{level}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.deadlineLabel}>
              Deadline <Text style={styles.optional}>(Optional)</Text>
            </Text>
            <Pressable style={styles.dateField} onPress={openDatePicker}>
              <Text style={deadline ? styles.dateText : styles.datePlaceholder}>
                {deadline ? formatDate(deadline) : 'Select date'}
              </Text>
              <View style={styles.dateFieldIcons}>
                {deadline && (
                  <Pressable hitSlop={8} onPress={() => setDeadline(null)}>
                    <Ionicons name="close-circle" size={20} color={colors.muted} />
                  </Pressable>
                )}
                <DateIcon width={27} height={27} />
              </View>
            </Pressable>
            <Modal visible={showDatePicker} transparent animationType="fade" onRequestClose={() => setShowDatePicker(false)}>
              <Pressable style={styles.modalBackdrop} onPress={() => setShowDatePicker(false)}>
                {/* Stops the backdrop's dismiss-on-press from also firing when
                    tapping the card itself. */}
                <Pressable style={[styles.modalCard, { width: modalWidth }]}>
                  <DateTimePicker
                    value={deadline ?? new Date()}
                    mode="date"
                    display={Platform.OS === 'ios' ? 'inline' : 'default'}
                    onChange={handleDateChange}
                  />
                  {Platform.OS === 'ios' && (
                    <Pressable style={styles.modalDoneButton} onPress={() => setShowDatePicker(false)}>
                      <Text style={styles.modalDoneText}>Done</Text>
                    </Pressable>
                  )}
                </Pressable>
              </Pressable>
            </Modal>

            <Pressable style={styles.submitButton} onPress={handleSubmit} disabled={!canSubmit}>
              <Text style={styles.submitButtonText}>Add to Radar</Text>
            </Pressable>
          </View>
        </Pressable>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// Figma reference frame is 393x852. Every position/size below is literal
// points, not a percentage — mixing a percentage `top` with a literal
// (non-scaling) `height` was the bug behind uneven gaps: SafeAreaView's top
// inset shrinks this screen's actual height below 852, so a percentage-based
// top scales down while a literal height doesn't, throwing off any gap that
// spans a scaled top and an unscaled height by a different amount each time.
// Literal throughout means every gap stays exactly what it's defined as,
// regardless of device height (the content just has more/less empty space
// below the button on a taller/shorter screen, same as Welcome/Create
// Account's non-scaling pills).
//
// Vertical rhythm uses exactly two gap values, applied uniformly across all
// three sections: SMALL_GAP (8) between a label and its own box directly
// below it, LARGE_GAP (20) between one section's box and the next section's
// label. The heading-to-first-label gap and the date-field-to-button gap are
// their own one-off values (not part of the repeating label/box rhythm).
// Positions below are computed top-to-bottom from these constants rather
// than independently-tuned numbers, so the hierarchy can't drift out of sync
// again. Tightened a third pass — heading pulled up much closer to the
// chevron (backButton's own top:46 is untouched, matching Home/Profile's
// safe-area inset — only the gap below it shrinks) and the heading-to-input
// gap trimmed further, since the form still read as sitting too low with too
// much dead air above "NEW ITEM". submitButton is deliberately NOT shifted —
// only top spacing changes, so it just ends up with more room below the
// date field than before, which is fine.
//   heading(top:84, h:108) -> gap 20 -> fieldLabel(h:19) -> gap 8 -> input(h:80)
//   -> charCounter -> gap 30 (22 + 8 for the counter) -> attentionLabel(h:19)
//   -> gap 8 -> segmentedControl(h:57)
//   -> gap 22 -> deadlineLabel(h:19) -> gap 8 -> dateField(h:51)
//   -> submitButton(top:599, h:51) — fixed, untouched
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: {
    flex: 1,
  },
  frame: {
    flex: 1,
    position: 'relative',
  },
  backButton: {
    position: 'absolute',
    // Nudged in from the 33 the heading uses — the chevron glyph has its own
    // internal padding within its 26x26 box, so a literal left:33 made the
    // visible mark sit noticeably right of the heading's own left ink edge.
    left: 27,
    top: 46,
  },
  heading: {
    position: 'absolute',
    left: 33,
    top: 84, // pulled in close to the back chevron
    width: 267,
    fontFamily: fonts.heading,
    fontSize: 90,
    letterSpacing: 0,
    textTransform: 'uppercase',
  },
  fieldLabel: {
    position: 'absolute',
    left: 33,
    top: 212,
    width: 146,
    fontFamily: fonts.extraBold,
    fontSize: 15,
    color: colors.text,
  },
  input: {
    position: 'absolute',
    left: 33,
    right: 33,
    top: 239, // small gap below fieldLabel
    // Exactly 2 lines: lineHeight(24)*2 + paddingTop(14) + paddingBottom(16).
    // Text beyond that scrolls within the fixed box (TextInput's native
    // multiline behavior) instead of growing the box taller.
    height: 80,
    fontFamily: fonts.body,
    fontSize: 20,
    lineHeight: 24,
    color: colors.text,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: 18,
    backgroundColor: colors.white,
    // paddingTop matches the vertical offset "Select date" gets from its own
    // field's vertical centering (~14pt for a 51pt-tall, ~24pt-line field),
    // so typed text starts the same distance from the top as that field's
    // text does, rather than the plain 16 used before.
    paddingTop: 14,
    paddingHorizontal: 16,
    paddingBottom: 16,
    textAlignVertical: 'top',
  },
  charCounter: {
    position: 'absolute',
    right: 33,
    top: 322, // just under the input's bottom edge (239 + 80 + 3)
    fontFamily: fonts.body,
    fontSize: 11,
    color: colors.muted,
  },
  attentionLabel: {
    position: 'absolute',
    left: 33,
    top: 349, // large gap below the input, nudged +8 to leave room for the char counter
    width: 146,
    fontFamily: fonts.extraBold,
    fontSize: 15,
    color: colors.text,
  },
  segmentedControl: {
    position: 'absolute',
    left: 33,
    right: 33,
    top: 376, // small gap below attentionLabel
    height: 57,
    flexDirection: 'row',
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: 18,
    backgroundColor: colors.white,
    overflow: 'hidden',
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBorder: {
    borderLeftWidth: 2,
    borderLeftColor: colors.border,
  },
  segmentSelected: {
    backgroundColor: colors.black,
  },
  segmentText: {
    fontFamily: fonts.extraBold,
    fontSize: 22,
    color: colors.black,
  },
  segmentTextSelected: {
    color: colors.white,
  },
  deadlineLabel: {
    position: 'absolute',
    left: 33,
    top: 455, // large gap below the segmented control
    width: 126,
    fontFamily: fonts.extraBold,
    fontSize: 15,
    color: colors.text,
  },
  optional: {
    opacity: 0.5,
  },
  dateField: {
    position: 'absolute',
    left: 33,
    right: 33,
    top: 482, // small gap below deadlineLabel
    height: 51,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: 18,
    backgroundColor: colors.white,
    paddingLeft: 17, // X:50 placeholder position - X:33 field position
    paddingRight: 14,
  },
  dateFieldIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dateText: {
    fontFamily: fonts.body,
    fontSize: 20,
    color: colors.text,
  },
  datePlaceholder: {
    fontFamily: fonts.body,
    fontSize: 20,
    color: colors.muted,
  },
  // The picker opens in a real Modal (its own native layer, not constrained
  // by this screen's absolute-positioned layout) — centered on screen with
  // full room for the inline calendar, rather than the previous inline
  // overlay anchored just below the date field, which could run off the
  // bottom of the screen with no way to reach the rest of the calendar.
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalCard: {
    alignItems: 'center', // centers the picker at its own natural width instead of forcing it to stretch
    backgroundColor: colors.white,
    borderRadius: 18,
    paddingVertical: 8,
    overflow: 'hidden', // clips anything the native picker renders past the rounded corners
  },
  modalDoneButton: {
    marginTop: 4,
    marginBottom: 6,
    marginHorizontal: 18,
    alignSelf: 'flex-end',
  },
  modalDoneText: {
    fontFamily: fonts.labelBold,
    fontSize: 16,
    color: colors.black,
  },
  submitButton: {
    position: 'absolute',
    left: 33,
    right: 33,
    top: 599, // larger gap below the date field, separating the CTA from the form fields
    height: 51,
    backgroundColor: colors.black,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitButtonText: {
    fontFamily: fonts.labelBold,
    fontSize: 25,
    letterSpacing: 0,
    color: colors.white,
    textAlign: 'center',
  },
});
