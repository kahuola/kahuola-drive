#include <stdio.h>
#include <sys/utsname.h>
int main(void) {
    struct utsname u; uname(&u);
    printf("Hello from Kahu Ola Drive on %s %s %s (%s)\n", u.sysname, u.release, u.version, u.machine);
    return 0;
}
