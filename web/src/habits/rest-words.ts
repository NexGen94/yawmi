// The words of «تراجع» on a rest day that the calendar (V3-06) and the habits board (V3-08) share. Kept here,
// with the habits, so the board does not load the calendar page's words and model.

/** Another tab was sending while «تراجع» was pressed: nothing was taken back, nor is it known to be sent;
 *  «تراجع» stays offered (V3-06 cleanup round). */
export const REST_BUSY = 'جارٍ الإرسال، فلم يُلغَ يوم الراحة بعد. يمكن المحاولة بعد لحظة.';
/** «تراجع» took today's rest back from some habits and found the others' logs gone (sent). */
export const REST_PARTIAL = 'أُلغي يوم الراحة لبعض العادات، وربما أُرسل لغيرها فبقي. يمكن تسجيلها اليوم فيستبدله.';
