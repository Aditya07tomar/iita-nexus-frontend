export function readSessionUser() {
    if (!localStorage.getItem('token')) return null;

    try {
        return JSON.parse(localStorage.getItem('user'));
    } catch {
        return null;
    }
}
